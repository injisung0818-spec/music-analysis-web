#include "factory.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"
#include <cmath>
#include <sys/stat.h>

constexpr int frames = 128;
constexpr int maxEvents = 256;
struct Midi {
    uint16 offset;
    uint8 channel, pitch, velocity, flags; // bit 0: note on, bit 1: live
    uint16 id;
};
static_assert(sizeof(Midi) == 8);

class Events final : public IEventList {
public:
    Midi data[maxEvents];
    uint32 count = 0;
    uint32 PLUGIN_API addRef() override { return 1; }
    uint32 PLUGIN_API release() override { return 1; }
    tresult PLUGIN_API queryInterface(const TUID id, void** out) override {
        *out = nullptr;
        if (memcmp(id, IEventList_iid, 16) && memcmp(id, FUnknown_iid, 16)) return kNoInterface;
        *out = this;
        return kResultOk;
    }
    int32 PLUGIN_API getEventCount() override { return count; }
    tresult PLUGIN_API addEvent(Event&) override { return kResultFalse; }
    tresult PLUGIN_API getEvent(int32 i, Event& e) override {
        if (i < 0 || i >= int(count)) return kInvalidArgument;
        auto m = data[i];
        e = {};
        e.sampleOffset = m.offset;
        e.flags = m.flags & 2 ? Event::kIsLive : 0;
        if (m.flags & 1) {
            e.type = Event::kNoteOnEvent;
            e.noteOn = {m.channel, m.pitch, 0, m.velocity / 127.f, 0, m.id};
        } else {
            e.type = Event::kNoteOffEvent;
            e.noteOff = {m.channel, m.pitch, m.velocity / 127.f, m.id, 0};
        }
        return kResultOk;
    }
};

static int render(IComponent *component, IAudioProcessor *processor, int rate, FILE *out) {
    BusInfo bus{};
    if (component->getBusCount(kEvent, kInput) < 1 ||
        component->getBusInfo(kAudio, kOutput, 0, bus) != kResultOk || bus.channelCount != 2 ||
        processor->canProcessSampleSize(kSample32) != kResultOk) return 3;

    for (auto dir : {kInput, kOutput}) {
        for (int i = 0; i < component->getBusCount(kAudio, dir); ++i)
            component->activateBus(kAudio, dir, i, dir == kOutput && i == 0);
    }
    component->activateBus(kEvent, kInput, 0, true);
    ProcessSetup setup{kRealtime, kSample32, frames, double(rate)};
    if (processor->setupProcessing(setup) != kResultOk ||
        component->setActive(true) != kResultOk) return 3;
    processor->setProcessing(true);

    Events events;
    ProcessContext context{};
    context.sampleRate = rate;
    float left[frames], right[frames], interleaved[2 * frames];
    float *channels[] = {left, right};
    AudioBusBuffers output;
    output.numChannels = 2;
    output.channelBuffers32 = channels;
    ProcessData block;
    block.numSamples = frames;
    block.numOutputs = 1;
    block.outputs = &output;
    block.inputEvents = &events;
    block.processContext = &context;
    uint32 latency = processor->getLatencySamples();
    bool warmup = true;
    do {
        @autoreleasepool {
            if (events.count > maxEvents ||
                fread(events.data, sizeof(Midi), events.count, stdin) != events.count) return 4;
            for (unsigned i = 0; i < events.count; i++) {
                auto& m = events.data[i];
                if (m.offset >= frames || m.pitch > 127 || m.velocity > 127 || m.channel > 15 ||
                    m.flags > 3 || (i && events.data[i-1].offset > m.offset)) return 4;
            }
            memset(left, 0, sizeof(left));
            memset(right, 0, sizeof(right));
            output.silenceFlags = 0;
            if (processor->process(block) != kResultOk || processor->getLatencySamples() != latency) return 5;
            for (int i = 0; i < frames; ++i) {
                if (!std::isfinite(left[i]) || !std::isfinite(right[i])) return 5;
                interleaved[2*i] = left[i];
                interleaved[2*i+1] = right[i];
            }
            if (warmup) {
                fwrite(&latency, sizeof(latency), 1, out);
                warmup = false;
            } else {
                fwrite(interleaved, sizeof(interleaved), 1, out);
                context.projectTimeSamples += frames;
            }
            if (fflush(out)) return 5;
        }
    } while (fread(&events.count, sizeof(uint32), 1, stdin) == 1);
    processor->setProcessing(false);
    component->setActive(false);
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 6) return 2;
    @autoreleasepool {
        FILE *out = fdopen(dup(STDOUT_FILENO), "wb");
        if (!out || !freopen("/dev/null", "w", stdout)) return 2;
        return withFactory(argv[1], argv[2], [&](auto factory, Host& host) {
            int count = factory->countClasses();
            if (count < 1 || count > 1024) return 2;
            for (int i = 0; i < count; ++i) {
                PClassInfo2 info{};
                if (factory->getClassInfo2(i, &info) != kResultOk ||
                    strncmp(info.category, kVstAudioEffectClass, sizeof(info.category)) ||
                    ![cidString(info.cid) isEqualToString:@(argv[3])]) continue;
                struct stat st;
                if (lstat(argv[2], &st) || !S_ISREG(st.st_mode)) return 2;
                auto stamp = std::to_string(st.st_dev) + ":" + std::to_string(st.st_ino) + ":" +
                    std::to_string(st.st_mtimespec.tv_sec * 1000000000LL + st.st_mtimespec.tv_nsec) +
                    ":" + std::to_string(st.st_size);
                if (stamp != argv[5]) return 2;
                IComponent *component = nullptr;
                if (factory->createInstance(info.cid, IComponent_iid, (void**)&component) != kResultOk ||
                    component->initialize(&host) != kResultOk) return 2;
                IAudioProcessor *processor = nullptr;
                if (component->queryInterface(IAudioProcessor_iid, (void**)&processor) != kResultOk) return 2;
                int result = render(component, processor, atoi(argv[4]), out);
                processor->release();
                component->terminate();
                component->release();
                return result;
            }
            return 2;
        });
    }
}
