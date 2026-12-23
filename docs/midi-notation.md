# MIDI 오선보 변환과 표시

## 표시 계층

[notation.ts](../frontend/src/midi/notation.ts)의 `notation(score, track)`은 MIDI 편집본 또는 원본과 트랙 하나를 받아 `Notation`을 만듭니다. DOM과 렌더러에 의존하지 않습니다. 입력은 편집기가 사용하는 시작 틱 순서의 음표와 시간순 메타 이벤트입니다. [Staff.tsx](../frontend/src/midi/Staff.tsx)가 이 결과로 현재 페이지의 SVG를 그립니다. 재생 중에는 기존 기호 위치를 이용해 재생선만 옮깁니다.

| 데이터 | 의미 |
| --- | --- |
| `clef` | 트랙의 정렬된 음높이 중 가운데 값이 MIDI 60 미만이면 낮은음자리표, 그 외는 높은음자리표 |
| `measures[].start/end` | 원본 PPQ 기준의 마디 시작과 다음 마디 시작 틱. 박자 변경 시 짧은 마디가 생길 수 있으며 마지막 마디는 곡보다 길 수 있음 |
| `beats/denominator/beatTicks` | 박자표의 분자·분모와 분모 음표 한 개의 원본 틱 수 |
| `tempos` | 마디 시작과 마디 안 템포 변경의 절대 틱과 4분음표 기준 BPM |
| `symbols[].offset/units` | 마디 시작 기준 위치와 길이. 4분음표가 96단위인 표시용 정수 좌표 |
| `denominator/dotted/triplet` | 기본 음가의 분모, 점 여부, 셋잇단 그룹의 시작 위치. 그룹 0도 유효함 |
| `heads` | 비어 있으면 쉼표. 나머지는 원본 음표 ID와 MIDI 음높이, 앞뒤 붙임줄 여부 |
| `approximate/truncated` | 표시용 근사 발생 여부와 마디 제한 도달 여부 |

원본 음표의 시작·종료를 변경하지 않습니다. 32분음표의 절반보다 마디선에 가까운 경계는 먼저 마디선과 맞춥니다. 셋잇단은 양쪽 내부 경계가 모두 있는 묶음만 인식합니다. 겹치는 음은 경계마다 한 화음으로 나누고 이어지는 음표 ID에 붙임줄을 붙입니다. 같은 높이의 중복 음은 한 음으로 줄입니다. 복잡한 다성부와 강세·페달·벤드 등의 표현은 원본을 참고해야 합니다.

## 렌더러 선택과 배포

[abcjs](https://github.com/paulrosen/abcjs)는 ABC 문자열을 중간에 생성해야 합니다. [VexFlow 4.2.5](https://github.com/0xfe/vexflow/tree/4.2.5)는 음표·화음의 개별 붙임줄·셋잇단을 객체로 구성하고 SVG 음표의 가로 위치를 얻을 수 있어 채택했습니다. 오선보를 열 때만 로컬 번들을 불러옵니다. 악보나 MIDI를 외부에 전송하지 않습니다.

[VexFlow MIT](https://github.com/0xfe/vexflow/blob/4.2.5/LICENSE)와 [Bravura SIL OFL 1.1](https://github.com/steinbergmedia/bravura/blob/master/LICENSE.txt) 고지를 [배포 파일](../frontend/public/notation-notices.txt)에 포함합니다.

## 악보 출력

두 출력은 현재 선택한 트랙의 전체 `Notation`을 읽습니다. 프로젝트, 원본 MIDI와 편집 기록을 바꾸지 않습니다. [공통 검사](../frontend/src/midi/scoreExport.ts)는 각 기호의 시작점과 음가, 마디 길이를 확인합니다. 화음은 한 번만 세고 쉼표도 합산합니다. 녹음 중이거나 음표가 없는 트랙, 채널 10 드럼, 10,000마디 제한으로 잘린 악보는 출력하지 않습니다. 독립된 여러 성부는 한 성부의 화음과 붙임줄로 근사합니다. 연주 강세, 페달, 벤드와 미세 타이밍을 보존하려면 MIDI를 사용하세요.

### 인쇄

[인쇄 창](../frontend/src/midi/printScore.ts)은 [화면과 공유하는 렌더러](../frontend/src/midi/engrave.ts)로 모든 마디를 다시 그립니다. 음자리표·박자·현재 템포를 마디마다 반복하고 이어지는 음은 마디 양쪽에 붙임줄을 나눠 그립니다. 화면처럼 임시표를 사용하며 별도 조표는 그리지 않습니다. [페이지 배치](../frontend/src/midi/printLayout.ts)는 A4 또는 Letter 세로 용지의 12mm 여백, 머리말과 쪽 번호 공간을 제외하고 마디별 SVG와 템포 문구의 실측 크기로 줄을 나눕니다. 긴 마디는 한 줄 폭으로 축소합니다. 한 줄을 두 페이지에 걸치지 않습니다. 긴 곡은 전체 SVG를 준비하는 데 시간과 메모리가 더 필요합니다.

### MusicXML 4.0

[변환기](../frontend/src/midi/musicxml.ts)는 한 트랙을 한 파트로 기록합니다. 4분음표를 96단위로 두고 8분음표 셋잇단은 각각 32단위를 기록합니다. [time-modification](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/time-modification/)의 3 대 2 비율을 실제 길이에 다시 곱하지 않습니다. 붙임줄은 화음의 각 음에 소리용 tie와 표기용 tied를 함께 둡니다. 박자가 도중에 바뀌면 앞 마디를 실제 표시 길이로 닫고 implicit 속성을 지정합니다. 곡의 마지막 마디는 남은 길이를 쉼표로 채웁니다.

마디 안의 템포는 [offset](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/offset/)과 sound에 반영합니다. 장·단조 조표는 MIDI 메타 이벤트를 사용합니다. 지속음 안에 조표가 바뀌면 forward와 backup으로 조표 위치를 지정하고 음표를 유지합니다. 음높이는 샵 위주로 기록하며 MusicXML의 옥타브 범위보다 낮은 MIDI 0~11은 오류를 안내합니다. 새 라이브러리 없이 브라우저에서 생성하며 기존 배포 고지를 유지합니다.

### 검증 기록

- Chrome 159에서 55마디 MIDI의 선택 트랙을 다운로드하고 인쇄 미리보기를 열었습니다. Chrome의 PDF 생성 기능으로 A4 6쪽, Letter 7쪽에서 모두 마지막 55마디를 확인했습니다. 인쇄 대화상자의 최종 저장 클릭과 실물 프린터는 미검증입니다.
- 다운로드한 파일이 [MusicXML 4.0 스키마](https://github.com/w3c/musicxml/tree/v4.0/schema) 검사를 통과했습니다. MuseScore 4.7.4 CLI로 프로젝트를 만들고 다시 열어 MusicXML로 변환했습니다. 55마디의 길이, 음표 머리 31개의 음높이·시작·길이·붙임줄, 템포와 조표 변경 위치가 일치했습니다. 두 변환 모두 파일 작성 후 종료할 때 mutex 오류가 발생했습니다. 프로젝트까지 정상인 트랙명의 & 기호가 MuseScore 재출력에서 한 번 더 이스케이프됐습니다.

### 템포·박자 맵과 시간 기준

[tempo.ts](../frontend/src/midi/tempo.ts)는 편집 위치를 원음 프로젝트에서는 초, 독립 MIDI에서는 틱으로 받습니다. 원음 변환은 각 경계의 실제 MIDI 시각에서 다음 경계까지의 차이를 계산해 반올림 오차 누적을 줄입니다. 음표 안에 저장된 벤드도 절대 시각을 거쳐 새 길이의 비율로 환산합니다. 저장된 편집본과 원본은 IndexedDB의 별도 필드에 유지합니다.

피아노 롤과 악보는 원본 PPQ와 시간순 메타 이벤트로 새 시간 맵을 만듭니다. 박자 변경은 새 마디를 시작하고 템포 변경은 마디 안에서도 가능합니다. 메트로놈과 그리드의 다음 경계는 `timeMap.nextMeter`로 찾을 수 있습니다. 출력용 96단위를 MIDI 편집에 역으로 적용하지 않습니다.
