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

## #37 연동 시 주의 사항

- 인쇄용 페이지는 전체 마디 데이터로 다시 배치합니다. 현재 화면의 16마디 단위와 재생선은 화면 전용입니다.
- MusicXML에서는 표시 단위와 원본 PPQ를 구별하고, 셋잇단의 실제 길이에 2/3을 다시 곱하지 않도록 합니다. 화음의 각 음표마다 붙임줄을 연결합니다.
- 원본의 미세 타이밍·조표·강세는 `Score`와 음표 ID로 조회합니다. 마지막 마디의 채움 쉼표와 박자 변경으로 생긴 짧은 마디를 구별합니다.
- #36 범위에는 PDF와 MusicXML 출력이 포함되지 않습니다.
