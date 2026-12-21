#pragma once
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

template<class Run>
static int withFactory(const char *path, const char *binary, Run run) {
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
    int result = run(classes, host);
    classes->release();
    base->release();
    leave();
    CFRelease(bundle);
    return result;
}
