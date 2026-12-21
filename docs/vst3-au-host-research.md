# 로컬 가상악기 호스트 조사와 설계

[이슈 #32](https://github.com/injisung0818-spec/music-analysis-web/issues/32) · 조사일 2026-12-21 · 코드 기준 `main`의 `f142cae4`

**결론은 선택형 로컬 호스트의 단계적 채택이다.** 먼저 macOS arm64에서 VST3 악기 하나를 별도 프로세스에 띄우고 브라우저로 소리를 돌려주는 구조를 검증한다. 같은 호스트의 macOS 전용 어댑터로 AU를 추가하고 Windows와 Linux에는 VST3만 검토한다. 기본 재생은 계속 Web Audio가 맡는다. 각 조합의 배포는 검증 전까지 보류한다.

이 문서는 설계 제안이다. 현재 설치하거나 실행할 플러그인 호스트는 없으며 이 조사에서 SDK를 빌드하거나 플러그인을 실행하지 않았다. 아래 경로와 API는 공식 자료에 근거한다. 대상 순서, 제한, 수치 기준은 프로젝트 제안이다.

## 1. 운영체제와 형식

| 시제품 대상 | 형식과 빌드 조건 | 검색 시작점 | 검증 상태 |
|---|---|---|---|
| macOS Apple Silicon | CMake와 Xcode/Clang으로 arm64 호스트 빌드. VST3 번들에 arm64 코드 필요 | 사용자 `~/Library/Audio/Plug-ins/VST3`, 공용 `/Library/Audio/Plug-ins/VST3` | 미검증 |
| macOS Apple Silicon | macOS SDK의 AVFAudio·AudioToolbox로 AU 악기 조회. AUv2와 AUv3를 따로 시험 | 시스템 등록 목록 사용. AUv2의 대표 위치는 사용자·공용 `Library/Audio/Plug-Ins/Components`. AUv3는 앱 확장 | 두 세대 모두 미검증 |
| Windows x64 | CMake와 MSVC, x64 VST3. 호스트와 모듈의 실행 아키텍처 일치 | Known Folder API로 사용자 `%LOCALAPPDATA%\Programs\Common\VST3`, 공용 `%ProgramFiles%\Common Files\VST3` 확인 | 미검증 |
| Linux x86_64 | CMake와 GCC 또는 Clang. 번들 안의 `Contents/x86_64-linux` 모듈과 배포판별 공유 라이브러리 의존성 확인 | `~/.vst3`, `/usr/{lib,lib64}/vst3`, `/usr/local/{lib,lib64}/vst3` | 미검증 |

- [Steinberg 설치 경로](https://steinbergmedia.github.io/vst3_dev_portal/pages/Technical%2BDocumentation/Locations%2BFormat/Plugin%2BLocations.html), [패키지 구조와 CPU 호환 조건](https://steinbergmedia.github.io/vst3_dev_portal/pages/Technical%2BDocumentation/Locations%2BFormat/Plugin%2BFormat.html), [SDK 빌드 환경](https://steinbergmedia.github.io/vst3_dev_portal/pages/Getting%2BStarted/How%2Bto%2Bsetup%2Bmy%2Bsystem.html)을 기준으로 로컬 기본 경로만 선정했다. macOS 네트워크 경로, 앱 전용 경로, 32비트 브리지, Rosetta 의존 실행, Windows ARM 및 Linux ARM은 초기 대상에서 제외한다. 최소 OS 버전은 SDK와 시험 악기 버전을 고정한 뒤 정한다.
- Apple은 [AU 설치 위치](https://support.apple.com/en-us/102239)와 [AUv2 및 AUv3의 설치 차이](https://support.apple.com/en-by/guide/logicpro/lgcp22a0dab0/12.3/mac/15.6)를 설명한다. [Apple Silicon의 별도 프로세스 실행](https://developer.apple.com/documentation/audiotoolbox/debugging-out-of-process-audio-units-on-apple-silicon)은 OS와 컴포넌트 조건에 따라 달라진다. 파일 유무만으로 호환성을 판정하지 않는다. Windows와 Linux에서 AU는 지원 대상이 아니다.

## 2. SDK와 호스트 라이브러리 선택

| 후보 | 장점 | 제약과 결정 |
|---|---|---|
| Steinberg VST 3 SDK 3.8.x와 C++ 호스팅 도우미 | [공식 호스트 예제](https://github.com/steinbergmedia/vst3_public_sdk/tree/master/samples/vst-hosting)로 모듈 로딩과 처리 순서를 검토할 수 있다. 세 OS에서 형식 어댑터를 공유한다. | 장치·스레드·버스 협상과 장애 처리를 직접 맡는다. VST3의 우선 후보로 채택한다. |
| Apple AVFAudio·AudioToolbox | 등록된 악기를 시스템 API로 조회하고 [비동기 인스턴스 생성](https://developer.apple.com/documentation/AudioToolbox/AUAudioUnit/instantiate%28with%3Aoptions%3AcompletionHandler%3A%29)을 지원한다. | macOS 전용 Objective-C++ 어댑터와 확장 수명 관리가 필요하다. AU 후보로 채택하되 VST3와 별도로 검증한다. |
| JUCE 8 | [플러그인 목록과 검색 UI](https://docs.juce.com/master/classjuce_1_1PluginListComponent.html) 등 공통 추상화로 형식별 구현량을 줄일 수 있다. | 라이선스 선택과 배포 조건 검토가 선행돼야 한다. 현재는 보류한다. |

### 배포 전 라이선스 확인

1. Steinberg는 [3.8부터 MIT 적용](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST%2B3%2BLicensing/VST3%2BLicense)을 명시한다. 배포 빌드에서는 태그와 하위 모듈 커밋을 고정하고 [SDK 저작권·허가 고지](https://github.com/steinbergmedia/vst3sdk/blob/master/LICENSE.txt)를 보존한다. 구버전이나 별도 의존성에 일괄 적용하지 않는다. [VST 명칭과 로고 지침](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST%2B3%2BLicensing/Usage%2Bguidelines.html)은 별도로 확인한다.
2. Apple 프레임워크 사용에는 [Xcode 및 Apple SDK 계약](https://www.apple.com/legal/sla/docs/xcode.pdf)의 macOS SDK 사용·배포 조항을 확인한다. Apple 브랜드의 macOS 환경에서 빌드하고 SDK 자체를 동봉하지 않는다. 외부 배포는 [Developer ID 서명과 공증](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/)을 검증한다. App Store 배포는 별도 검토 대상이다.
3. [JUCE 라이선스](https://github.com/juce-framework/JUCE/blob/master/LICENSE.md)는 AGPLv3 또는 JUCE 상용 라이선스 선택을 요구한다. 이 저장소의 [PolyForm Noncommercial 1.0.0](../LICENSE)과 [배포 고지](../TERMS.md)를 유지하면서 결합물과 소스 제공 의무를 충족할 수 있는지 확인되지 않았다. 비상업적 사용이나 프로세스 분리만으로 의무가 해소된다고 가정하지 않는다.
4. SDK 사용 허가는 개별 악기·프리셋·샘플의 재배포 허가와 별개다. 사용자가 직접 설치하고 허가받은 악기만 연결하며 바이너리, 라이선스 파일, 사용자 음원은 저장소와 배포물에 넣지 않는다. 실제 배포 시 채택한 버전별 고지와 권리 검토 결과를 남긴다.

## 3. 프로젝트 연결 지점

| 현재 코드에서 확인한 동작 | 설계에 미치는 영향 |
|---|---|
| [실행 스크립트](../start.command)는 기본적으로 로컬 프런트엔드 8282와 백엔드 8000을 사용한다. [Vite](../frontend/vite.config.ts)는 `/api`를 프록시한다. | 호스트는 사용자가 별도 설치하고 명시적으로 시작한다. 호스트 없이도 편집기가 열린다. |
| [FastAPI](../backend/app/main.py)는 자체 작업 큐를 실행할 수 있다. 하이브리드 모드에서는 [Go 서버](../backend/go/main.go)가 Python 워커를 시작하고 [작업 큐](../backend/go/jobs.go)가 내부 처리 요청을 보낸다. | 플러그인 스캔·렌더링을 분석 큐와 워커 소켓에 넣지 않는다. 두 백엔드에서 같은 브라우저 연결 방식을 쓴다. [기존 라우트](../backend/go/routes.go) 변경은 전제하지 않는다. |
| [Session](../frontend/src/midi/Session.tsx)이 프로젝트별 Player와 선택 트랙을 관리하고 [Mixer](../frontend/src/midi/Mixer.tsx)가 음색과 볼륨을 바꾼다. | 플러그인 할당은 트랙별 선택 사항이다. 기존 GM 프로그램·드럼 키트와 원본/편집본은 보존한다. |
| [Player](../frontend/src/midi/synth.ts)의 `configure`가 음소거·솔로를 걸러내고 `pump`가 약 30 ms마다 140 ms 앞까지 예약한다. 일반 재생의 시작 여유는 24 ms다. | 이 값들은 브라우저의 예약 설정이다. 플러그인 왕복 지연이나 보장된 마감 시간이 아니다. |
| [live.ts](../frontend/src/midi/live.ts)는 입력 채널·음높이별로 발음을 관리한다. [recording.ts](../frontend/src/midi/recording.ts)는 입력 시각을 틱으로 변환한다. | 소리 출력 경로만 분기한다. 녹음 원본, 정렬, 실행 취소와 [표준 MIDI 내보내기](../frontend/src/midi/model.ts)에 호스트 지연을 더하지 않는다. |

### 연결 후보

| 방식 | 이점 | 비용 및 판단 |
|---|---|---|
| 브라우저에서 루프백 WebSocket으로 직접 연결 | 기존 UI와 두 백엔드에 공통으로 적용할 수 있고 제어·이벤트·바이너리 반환이 가능하다. | 인증과 버퍼 상한을 직접 관리한다. 로컬 전용 시제품에 채택한다. |
| Go 또는 FastAPI가 브라우저 연결을 받아 로컬 IPC로 중계 | 포트와 프로세스 관리를 한곳에 둘 수 있다. | 두 진입점의 수명·권한 처리, 추가 복사와 장애 전파를 검증해야 한다. 원격 서버가 사용자 컴퓨터의 악기를 찾을 수도 없다. 보류한다. |
| [Chrome 확장 Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) | 허용 확장과 네이티브 앱을 등록해 호출자를 좁힐 수 있다. | 확장 배포와 OS별 등록이 필요하고 JSON 메시지 중계는 지속적인 PCM 반환에 불리하다. 관리형 설치의 제어 경로 후보로 남긴다. |
| 데스크톱 앱에 UI와 호스트 내장 | 로컬 IPC와 오디오 장치를 앱에서 통제한다. | 현재 브라우저 실행·업데이트 절차가 달라진다. 루프백 방식이 성능 기준을 넘지 못할 때 재검토한다. |

### 권장 데이터 흐름

```text
Web MIDI ──┬─→ capture → TimeMap → 기존 녹음·편집 이력
           └─→ connectInput ─┐
Score → TimeMap → pump ──────┴─→ 트랙별 출력 선택
                                 ├─ 기본 → SampleBank / 합성기 ─────────┐
                                 └─ 외부 → 브라우저 Worker → 로컬 관리자 │
                                                     ↓ 로컬 IPC         │
                                          분리된 악기 렌더 프로세스      │
                                                     ↓ PCM              │
                        관리자 → Worker → AudioWorklet → 트랙 Gain ─────┤
                                                                      ↓
비교 음원 → reference ────────────────────────→ 컴프레서 ← Player.bus
                                                  ↓
                                           master → 출력 장치
```

관리자는 인증·목록·자식 프로세스 수명만 담당한다. 스캐너와 렌더러는 별개로 실행한다. 초기에는 외부 악기 한 트랙, 이벤트 입력 한 버스, 스테레오 출력 한 쌍만 지원한다. 이후에는 트랙별 인스턴스와 실패 범위를 분리한다. 검증되지 않은 플러그인 코드는 관리자와 분석 프로세스에서 로드하지 않는다.

### 이벤트와 시간 기준

1. 연결 때 프로토콜 버전, 지원 형식, AudioContext 표본율, 채널 수, 처리 블록 크기를 협상한다. 선택된 클래스의 인스턴스 생성과 버스·표본율 설정, 무음 블록 시험이 성공해야 `ready`를 보낸다. 그 전에는 기본 음색을 사용한다.
2. 메시지에는 세션, 트랙, 출처(live 또는 timeline), 재생 세대, 순번, 음표 ID, 채널, 음높이, 강세, 목표 프레임을 담는다. 같은 프레임의 재타건은 Off를 먼저 처리한다. 건반은 입력 채널과 키로 짝을 찾고 악기에는 대상 트랙 채널을 전달한다. 실제 입력의 Velocity 0은 Off로 해석한다. 건반 이벤트는 가장 이른 미처리 블록에 넣는다.
3. 피아노 롤은 `round((Player.origin + map.seconds(tick)) × sampleRate)`로 시작과 끝을 각각 구한다. 템포 전환을 가로지르는 길이도 끝 틱을 따로 변환한다. 현재 `pump`는 Web Audio 소스에 길이를 바로 지정하므로 외부 경로에는 **미래 Off를 보관하는 큐**가 필요하다. 멀리 있는 Off가 직후 On을 막지 않게 프레임순으로 꺼낸다. 탐색 시 이미 울리던 지속음은 남은 길이로 다시 시작하고 지난 드럼 타격은 건너뛴다.
4. VST3는 [블록 내 sampleOffset](https://steinbergmedia.github.io/vst3_doc/vstsdk/vsteventshelper_8h.html)과 [NoteOnEvent](https://steinbergmedia.github.io/vst3_doc/vstinterfaces/structSteinberg_1_1Vst_1_1NoteOnEvent.html)를 사용해 강세를 127로 나눈다. AU는 [scheduleMIDIEventBlock](https://developer.apple.com/documentation/audiotoolbox/auaudiounit/schedulemidieventblock)에 렌더 표본 시각과 MIDI 바이트를 전달한다. 오디오 처리 구간에서 소켓 대기·파일 접근·동적 할당을 피한다.
5. 음표 강세는 악기에 한 번만 전달한다. CC7과 트랙 볼륨은 기존 `volumeAt`을 외부 트랙 Gain에 한 번 적용하고 CC7을 악기에 중복 전송하지 않는다. 음소거·솔로, 비교 음원, 전체 볼륨은 기존 경로를 따른다. 기존 음색 미리듣기는 기본 악기에 한정한다. 프로그램 변경으로 외부 프리셋을 바꾸지 않는다. 피치 벤드 등 미지원 표현이 있는 트랙은 경고와 함께 기본 경로를 유지한다.
6. 곡 일시정지·탐색·재예약은 timeline 세대만 바꾸고 건반 입력은 유지한다. 물리 건반과 악보의 동일 음이 겹치면 출처별 ID로 관리하고 개별 해제가 불가능한 악기는 채널·키별 마지막 해제에서 Off를 보낸다. 입력 장치 변경은 live만 정리한다. 음소거·악기 교체·편집기 종료 시 해당 출력 전체를 정리한다. 녹음 카운트인은 기존 클릭 경로에 남긴다.

### 오디오 반환과 지연 예산

- **브라우저 반환을 우선 시험한다.** [WebSocket](https://websockets.spec.whatwg.org/) 제어 연결과 별도의 인증된 PCM 연결을 사용한다. Worker가 세대·첫 프레임·프레임 수·표본율이 붙은 Float32 스테레오 블록을 받아 재사용 가능한 버퍼로 [AudioWorklet](https://www.w3.org/TR/webaudio/#AudioWorklet)에 전달한다. 렌더러는 브라우저가 요청한 프레임 구간만 채운다. Worklet은 실제 출력 배열 길이만큼 소비한다. 버퍼가 비면 무음을 내고 늦은 블록은 버린다. 큐가 차면 추가 요청을 멈춘다. 처리 블록과 브라우저 출력 단위가 같다고 가정하지 않는다.
- 네이티브 장치 직접 출력은 PCM 반환 비용이 적지만 두 출력 시계가 달라지고 현재의 마스터·컴프레서·비교 음원과 동기화가 어렵다. 지연 비교용으로만 측정한다. 두 경로로 같은 트랙을 동시에 울리지 않는다.
- 48 kHz에서 128프레임은 2.67 ms, 세 블록은 8 ms다. 스테레오 Float32 한 트랙은 원시 데이터만 초당 384,000바이트다. 이 계산에 브라우저 입력, 메시지 왕복, 처리 대기, 플러그인 내부 지연과 장치 출력 지연이 추가된다. **실측값은 없다.**
- [VST3 보고 지연](https://steinbergmedia.github.io/vst3_dev_portal/pages/FAQ/Processing.html)은 표본 수, [AU 지연](https://developer.apple.com/documentation/AudioToolbox/AUAudioUnit/latency)은 초다. 프레임 단위로 통일한다. 악보는 목표 출력 프레임에서 내부 지연을 뺀 위치에 이벤트를 넣고 반환 버퍼와 통신 여유만큼 먼저 렌더링한다. 시작 시 필요한 준비 시간이 24 ms를 넘으면 반주·원음·카운트인의 기준을 함께 늦춘다. 140 ms 예약 구간으로도 부족하거나 지연 변경에 재동기화할 수 없으면 기본 음색으로 전환한다. 라이브 연주는 미리 당길 수 없으므로 실제 왕복 시간을 별도 측정한다.

## 4. 검색과 트랙 선택

1. **명시적 검색** — 사용자가 로컬 관리자에서 허용한 루트만 조사한다. 네트워크 볼륨, 루트 밖으로 나가는 심볼릭 링크, 업로드 폴더, 브라우저가 지정한 임의 경로를 거부한다. 정규 경로·수정 정보·크기·버전으로 캐시를 무효화하고 로드 직전에 파일 동일성을 재확인한다. 변경이 감지되면 재검색한다.
2. **VST3** — [moduleinfo.json](https://steinbergmedia.github.io/vst3_dev_portal/pages/Technical%2BDocumentation/VST%2BModule%2BArchitecture/ModuleInfo-JSON.html)의 클래스 정보를 후보로만 사용한다. 누락되거나 오래됐을 수 있으므로 별도 스캐너에서 팩토리 클래스를 열거한다. 한 모듈의 여러 클래스를 각각 표시한다. Instrument 분류와 이벤트 입력·오디오 출력 가능 여부를 확인한다. 식별 키는 형식과 정규화된 클래스 CID다. 이름·제조사·버전·아키텍처는 표시와 진단에 사용한다.
3. **AU** — [AVAudioUnitComponentManager](https://developer.apple.com/documentation/avfaudio/avaudiounitcomponentmanager/components%28matching%3A%29-9qt94)로 [MusicDevice](https://developer.apple.com/documentation/AudioToolbox/kAudioUnitType_MusicDevice)를 찾는다. 형식과 [AudioComponentDescription](https://developer.apple.com/documentation/audiotoolbox/audiocomponentdescription)의 type·subtype·manufacturer를 키로 보존한다. 동일 키의 후보가 여럿이면 버전과 설치 위치를 로컬에서 확인하고 다시 선택하도록 한다. 이름이 같다는 이유로 자동 연결하지 않는다.
4. **보존 범위** — [IndexedDB 프로젝트](../frontend/src/midi/storage.ts)에 선택 사항인 트랙 ID별 형식·식별 키·표시명만 저장하는 방안을 권장한다. 기존 프로젝트는 할당 없음으로 읽는다. 경로와 검사 캐시는 로컬 관리자에만 남긴다. 트랙 이름 변경과 재실행 후에도 키를 다시 대조한다. MIDI 파일의 프로그램 번호는 기존 값을 유지하고 플러그인 경로·상태·인증 정보는 내보내지 않는다. 표준 MIDI 재가져오기는 새 프로젝트로 취급한다.

## 5. 연결 권한, 장애 대응과 오프라인 조건

### 로컬 접근 제어

- 로컬 전용으로 실행한 UI에서만 연결을 제안한다. [현재 개발 서버](../frontend/package.json)의 기본 바인딩은 `0.0.0.0`이므로 이를 신뢰 경계로 삼지 않는다. 시제품은 UI도 루프백에 바인딩한다. 관리자는 `127.0.0.1`의 지정 포트만 열고 원격 배포 페이지, LAN 접근, 자동 포트 탐색과 외부 프록시를 허용하지 않는다.
- HTTP 업그레이드 시 실제 연결 주소, Host와 포트, 경로, Origin을 정확히 대조한다. 예를 들어 시작 시 승인한 `http://localhost:8282`만 허용한다. 다른 포트·도메인, 누락된 Origin과 `null`을 거부한다. CORS 설정에 의존하지 않는다. [OWASP WebSocket 지침](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)과 [Chrome 로컬 네트워크 접근 조건](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)도 확인한다. 브라우저 정책이 차단하면 권한 우회를 유도하지 않고 기본 재생을 유지한다.
- 최초 연결은 사용자가 로컬 관리자에 표시된 일회용 페어링 값을 UI에 입력하고 관리자가 요청 출처를 확인한 뒤 승인한다. 첫 메시지 인증 전에는 목록도 공개하지 않는다. 짧은 만료 시간, 시도 제한, 일회 사용을 적용한다. PCM 연결은 승인된 세션에 묶인 별도 일회용 권한으로 연결한다. 토큰은 메모리에만 두고 URL·로그·프로젝트·로컬 저장소에 남기지 않는다. 연결 종료 시 폐기한다.
- 세션별 명령 허용 목록과 악기 핸들을 사용한다. 메시지 크기·빈도·채널·유한한 숫자·프레임 범위·순번을 검증하고 미지원 명령은 거부한다. 셸 명령, 임의 파일 읽기, 플러그인 업로드를 제공하지 않는다. 로컬 연결도 악성 로컬 프로세스나 허용된 UI의 스크립트 침해까지 막아 주지 않는다.
- 스캐너와 렌더러는 일반 사용자 권한으로 실행하고 관리자의 인증 정보·리스닝 소켓을 상속하지 않는다. OS별로 파일·네트워크 접근 제한과 프로세스 종료 정책을 시험한다. 별도 프로세스는 충돌 전파를 줄이지만 그 자체로 보안 샌드박스를 제공하지 않는다. macOS [라이브러리 검증 예외](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation)는 기본으로 켜지 않는다. 서명 정책에 막힌 악기는 미지원으로 표시하고 별도 보안 검토 후 전용 로더에 한해 예외 필요성을 판단한다.

### 실패 시 동작

| 발생 상황 | 즉시 처리 | 복구와 사용자 안내 |
|---|---|---|
| 관리자 미설치·연결 거부·프로토콜 불일치 | 스캔과 외부 선택만 비활성화한다. | 기본 음색과 파일 편집·저장을 유지하고 설치 상태와 재연결 동작을 표시한다. |
| 스캔 중 충돌·응답 정지 | 후보별 스캐너 종료 후 다음 후보로 넘어간다. 첫 시험 제한은 후보당 10초다. | 실패한 버전만 격리하고 이유를 표시한다. 파일 변경이나 명시적 재시도 전 자동 재실행을 막는다. |
| 누락·중복 식별자·라이선스 실패·버스 불일치 | 저장된 선택과 실제 출력 상태를 구분한다. 준비 완료 전 기본 출력을 유지한다. | 대체 악기를 임의로 고르지 않는다. 재검색·다시 선택·기본 음색 사용을 제공한다. |
| 렌더러 충돌·비정상 표본·반복적인 버퍼 고갈 | 해당 트랙만 반환 게인을 낮추고 세대를 무효화한다. 비정상 PCM은 버린다. | 남은 곡은 기본 악기로 계속 재생한다. 다른 트랙과 녹음 시계를 재시작하지 않는다. |
| 관리자 종료·소켓 끊김·절전 복귀 | 외부 경로 전체를 무효화한다. 렌더러는 관리자 연결이 끊기면 자체 정리 후 종료한다. | 편집본과 장치 선택을 보존하고 재인증 전 기본 경로만 사용한다. 자동 재시작 반복을 금지한다. |
| 정상 종료·장치 분리 | 해당 범위의 미래 이벤트를 취소하고 열린 음에 Off를 보낸다. 편집기 종료 시 인스턴스와 소켓을 해제한다. | 장치 분리 시 기존 녹음 종료 정책을 따른다. 곡 일시정지로 건반 발음까지 지우지 않는다. |

**전환 순서** — 문제가 생긴 출력의 세대를 올리고 해당 PCM 큐와 예약 이벤트를 비운다. 가능하면 짧게 감쇠하고 음표별 Off와 지원되는 전체 음 해제 신호를 보낸다. 죽은 프로세스의 응답을 기다리지 않는다. 유지 중인 키와 악보의 남은 음을 브라우저가 가진 기록에서 복원한다. 드럼은 지난 타격을 반복하지 않는다. 트랙별 커서를 현 위치로 맞춰 기존 SampleBank와 합성기로 이어간다. 새 입력의 Off도 대체 발음으로 전달한다. 늦게 도착한 이전 세대의 PCM은 무시한다. 정확한 악기 내부 위상이나 잔향은 복원할 수 없다. 재연결 시에는 사용자가 다시 활성화한 안전한 시점에만 출력을 바꾼다.

**오프라인 조건** — UI와 호스트, 악기, 필요한 샘플과 의존성을 미리 설치하고 악기의 오프라인 사용 권한을 확인한다. 일부 악기는 온라인 활성화·주기적 갱신이 필요할 수 있다. 호스트 자체는 외부 검색이나 인증 서버를 요구하지 않도록 설계한다. 네트워크를 차단한 상태에서 로드할 수 없는 악기는 기본 음색으로 대체한다. 타사 코드의 통신 차단 여부는 OS별 시험 전까지 보장하지 않는다. 기존 분리·전사 모델은 로컬에 유지하고 외부 추론 API를 추가하지 않는다.

## 6. 후속 작업과 채택 기준

| 단계 | 구현 경계 | 통과 조건 |
|---|---|---|
| [#33 검색과 트랙 선택](https://github.com/injisung0818-spec/music-analysis-web/issues/33) | 로컬 관리자 설치·시작 안내, 프로토콜 버전·인증, 격리 스캔, 목록과 실패 상태, Mixer 선택, IndexedDB 복원, 기본 음색 복귀를 구현한다. 먼저 macOS arm64 VST3로 검증하고 OS·형식별로 지원 표시를 연다. | 설치 악기의 이름이 같아도 식별 키로 구분한다. 다른 트랙 선택은 유지한다. 미설치·빈 목록·스캔 실패·재연결·재시작 중에도 편집과 MIDI 저장이 가능하다. 선택만 된 상태에는 ‘기본 음색으로 재생 중’을 표시한다. |
| [#44 건반·피아노 롤 라우팅](https://github.com/injisung0818-spec/music-analysis-web/issues/44) | #33의 식별 키와 [#28](https://github.com/injisung0818-spec/music-analysis-web/issues/28)의 입력 수명을 이용해 악기 인스턴스·MIDI 예약·PCM 반환·혼합·지연 보정·장애 복구를 구현한다. | 건반과 악보가 같은 악기로 연주되고 중복 발음이 없다. 해당 렌더러를 강제 종료해도 다른 트랙·재생 위치·녹음이 유지되고 기본 음색으로 이어진다. |
| 별도 검토 | 플러그인 자체 편집창, 상태 덩어리와 프리셋 저장, 멀티 출력, 효과 체인, 악기 오디오 파일 렌더링, 플러그인 배포 | 초기 두 이슈의 완료 조건에서 제외한다. 권한·저장·호환성 요구사항을 별도로 정한다. |

#33에서 먼저 합의할 메시지는 버전 협상, 인증, 지원 형식 조회, 스캔 시작·취소·진행·완료, 목록 조회, 선택 키 확인, 연결 상태다. 각 응답은 요청 ID와 성공 여부를 포함하고 오류는 미설치·권한 거부·비호환·시간 초과·격리로 구분한다. 이전 검색 결과가 최신 결과를 덮지 않도록 검색 ID를 비교한다. #44의 오디오 연결과 실제 MIDI 송신은 이 단계에서 열지 않는다.

### 로컬 시제품 검증 절차

아래 절차는 향후 시제품용이다. 시험용 악기는 프로세스 밖에서 오류를 유발할 수 있는 자체 테스트 더블과 사용 허가가 있는 실제 악기로 나눈다. 결과는 OS·형식·악기별로 기록한다.

1. **환경 고정** — OS 빌드, CPU, 브라우저, SDK 태그·커밋, 호스트 빌드, 서명 방식, 악기 버전·식별 키, 오디오 장치와 표본율, 블록 수를 기록한다. 48 kHz·128프레임부터 시작하고 44.1 kHz와 64·256프레임도 협상 가능한 경우 반복한다. FastAPI 단독과 Go 하이브리드에서 호스트 없는 기준 재생을 먼저 확인한다.
2. **발견과 보존** — 기본 루트의 정상 악기, 여러 클래스를 가진 모듈, 동명이인, 잘못된 CPU 형식, 손상·정지하는 시험 모듈, 빈 폴더를 준비한다. 검색과 취소, 재시작, 파일 이동과 버전 변경을 반복한다. 편집본을 다시 열어 동일 키만 복원되는지 확인하고 스캔 실패 건수와 격리 목록을 대조한다.
3. **접근 제어** — 로컬 전용 시험 환경에서 미승인 출처, 만료된 페어링, 재사용 권한, 세션이 다른 오디오 연결에 목록·이벤트·PCM이 전달되지 않는지 확인한다. 네트워크를 차단하고 재실행한다. 인증 값과 로컬 경로가 로그·IndexedDB·MIDI 파일에 없는지 점검한다.
4. **이벤트 정확성** — 외부 트랙과 기본 트랙에 같은 틱의 짧은 시험음을 배치한다. 120→80 BPM, 4/4→6/8, 반복음, 건반과 악보의 같은 키, 화음, Velocity 1·64·127, Velocity 0 Off, CC7, 음소거·솔로와 카운트인을 시험한다. 재생·정지·탐색·기기 해제 후 남은 음 수와 중복 Note On 수가 0이어야 한다. 원본 타이밍 녹음과 MIDI 재가져오기 결과는 기본 경로와 비교한다.
5. **지연 측정** — 어택이 즉시 시작되는 시험 악기로 1,000회 이상 입력한다. 브라우저 이벤트 시각, 큐 도착·렌더 프레임, Worklet의 첫 유효 프레임을 순번으로 연결한다. 서로 다른 프로세스의 시각을 그대로 빼지 않는다. [getOutputTimestamp](https://www.w3.org/TR/webaudio/#dom-audiocontext-getoutputtimestamp)로 출력 시각을 추정하고 물리 루프백이 가능하면 공통 시계에서 입력 표식과 출력 파형 차이를 별도 측정한다. 추정치와 실측치를 구분해 중앙값·p95·최댓값, 트랙 간 오차, 10분간 버퍼 고갈·초과 횟수, CPU와 메모리를 기록한다. 로컬 분석 작업을 병행한 상태에서도 반복한다.
6. **복구 시험** — 길게 누른 음이 있는 동안 렌더러와 관리자를 각각 종료하고 연결 중단·재연결을 반복한다. 이전 세대 메시지가 무시되는지 확인한다. 정상 종료 후 남은 자식 프로세스·리스너가 없고, 복구 후 다른 트랙과 녹음 결과가 유지돼야 한다.

**초기 판단선** — 48 kHz·128프레임, 지연을 추가하지 않는 시험 악기 한 개에서 입력 이벤트부터 출력까지 p95 25 ms 이하, 악보 트랙 간 어택 오차 p95 5 ms 이하, 정상 부하 10분간 버퍼 고갈 0회를 목표로 제안한다. 이는 공식 보증이나 시험 성적이 아니다. 권한 검증 실패, 편집 손실, 고착음이 재현되면 배포를 보류한다. 지연이 기준을 넘으면 큐 길이와 블록 크기별 결과를 비교하고, 개선되지 않으면 네이티브 직접 출력 실험을 별도 제안한다. 그동안 기본 재생을 유지한다.

### 이번 조사에서 확인한 범위

- 저장소 코드와 공식 문서, 라이선스 원문을 대조했다. 현재 브라우저 재생과 분석 백엔드 사이에 플러그인 의존성을 추가할 필요가 없다는 설계 판단을 내렸다.
- 기존 프런트엔드 MIDI 테스트 20개와 프로덕션 빌드가 통과했다. 이 결과는 현행 MIDI 동작의 기준선이다.
- 시제품 실행 환경과 실측 결과는 없다. macOS AUv2·AUv3·VST3, Windows VST3, Linux VST3와 모든 실제 플러그인의 호환성, 서명, 오프라인 활성화, 지연, 격리는 **미검증**이다.
