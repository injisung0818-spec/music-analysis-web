// One process per bundle. Load the exact executable checked by the manager.
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <unistd.h>
#include <atomic>
#include <string>
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivsthostapplication.h"

using namespace Steinberg;
using namespace Steinberg::Vst;

class Host final : public IHostApplication {
    std::atomic<uint32> refs{1};
public:
    uint32 PLUGIN_API addRef() override { return ++refs; }
    uint32 PLUGIN_API release() override { return --refs; }
    tresult PLUGIN_API queryInterface(const TUID id, void** result) override {
        *result = nullptr;
        if (memcmp(id, IHostApplication_iid, 16) && memcmp(id, FUnknown_iid, 16))
            return kNoInterface;
        *result = static_cast<IHostApplication*>(this);
        addRef();
        return kResultOk;
    }
    tresult PLUGIN_API getName(String128 name) override {
        const char16_t text[] = u"Local MIDI Discovery";
        memcpy(name, text, sizeof(text));
        return kResultOk;
    }
    tresult PLUGIN_API createInstance(TUID, TUID, void** out) override {
        *out = nullptr;
        return kNoInterface;
    }
};

static NSString *cidString(const TUID id) {
    NSMutableString *key = [NSMutableString stringWithCapacity:32];
    for (int i = 0; i < 16; ++i) [key appendFormat:@"%02X", (unsigned char)id[i]];
    return key;
}

static int inspect(const char *path, const char *binary, FILE *output) {
    NSURL *url = [NSURL fileURLWithPath:@(path) isDirectory:YES];
    CFBundleRef bundle = CFBundleCreate(nullptr, (__bridge CFURLRef)url);
    if (!bundle) return 2;
    void *module = dlopen(binary, RTLD_NOW | RTLD_LOCAL);
    if (!module) return 2;
    auto enter = reinterpret_cast<bool (*)(CFBundleRef)>(dlsym(module, "bundleEntry"));
    auto leave = reinterpret_cast<bool (*)()>(dlsym(module, "bundleExit"));
    auto factory = reinterpret_cast<IPluginFactory* (*)()>(dlsym(module, "GetPluginFactory"));
    if (!factory || !enter || !leave || !enter(bundle)) return 2;
    auto base = factory();
    if (!base) return 2;
    Host host;
    IPluginFactory2 *classes = nullptr;
    if (base->queryInterface(IPluginFactory2_iid, (void**)&classes) != kResultOk) return 2;
    IPluginFactory3 *extended = nullptr;
    if (base->queryInterface(IPluginFactory3_iid, (void**)&extended) == kResultOk) {
        extended->setHostContext(&host);
        extended->release();
    }
    NSMutableArray *items = [NSMutableArray array];
    int count = classes->countClasses();
    if (count < 1 || count > 1024) return 2;
    for (int i = 0; i < count; ++i) {
        PClassInfo2 info{};
        if (classes->getClassInfo2(i, &info) != kResultOk) return 2;
        if (strncmp(info.category, kVstAudioEffectClass, sizeof(info.category))) continue;
        std::string tags(info.subCategories, strnlen(info.subCategories, sizeof(info.subCategories)));
        if (("|" + tags + "|").find("|Instrument|") == std::string::npos) continue;
        IComponent *component = nullptr;
        if (classes->createInstance(info.cid, IComponent_iid, (void**)&component) != kResultOk) return 2;
        if (component->initialize(&host) != kResultOk) return 2;
        bool instrument = component->getBusCount(kEvent, kInput) > 0 &&
                          component->getBusCount(kAudio, kOutput) > 0;
        component->terminate();
        component->release();
        if (!instrument) continue;
        NSString *name = [[NSString alloc] initWithBytes:info.name
            length:strnlen(info.name, sizeof(info.name)) encoding:NSUTF8StringEncoding];
        if (!name.length) return 2;
        [items addObject:@{@"cid": cidString(info.cid), @"name": name}];
    }
    classes->release();
    base->release();
    leave();
    CFRelease(bundle);
    NSData *data = [NSJSONSerialization dataWithJSONObject:items options:0 error:nil];
    if (!data) return 2;
    fwrite(data.bytes, 1, data.length, output);
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 3) return 2;
    @autoreleasepool {
        FILE *output = fdopen(dup(STDOUT_FILENO), "w");
        if (!output || !freopen("/dev/null", "w", stdout)) return 2;
        int status = inspect(argv[1], argv[2], output);
        fclose(output);
        return status;
    }
}
