#include "factory.h"

static int inspect(IPluginFactory2 *classes, Host& host, FILE *output) {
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
        int status = withFactory(argv[1], argv[2], [&](auto classes, Host& host) {
            return inspect(classes, host, output);
        });
        fclose(output);
        return status;
    }
}
