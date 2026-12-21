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
