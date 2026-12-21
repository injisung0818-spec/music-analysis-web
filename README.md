# Local Music Analysis MVP

> MP3·WAV를 보컬·드럼 등 6개 스템으로 분리하고 BPM·키·코드를 분석합니다. DAW형 화면에서 스템을 재생하고 편집용 파일로 내보내는 로컬 우선 음악 분석 도구입니다.

**한국어** | [English](README.en.md) | [사용 약관 / Terms of Use](TERMS.md)

[로컬에서 체험하기](#로컬에서-체험하기) · [시스템 아키텍처](#시스템-아키텍처) · [성능 검증](#성능-검증)

## 프로젝트 소개

프로듀서·연주자·리믹서가 곡의 구조를 파악하고 편곡에 필요한 소스를 준비할 수 있도록 만든 개인 프로젝트입니다. 한 번 업로드하면 파트별 파형과 코드 진행이 같은 타임라인에 표시됩니다. 보컬이나 악기를 따로 듣고, 필요한 스템을 샘플 정렬이 유지되는 WAV·FLAC이나 MIDI 초안으로 가져갈 수 있습니다.

직접 구현한 부분은 React 멀티트랙 플레이어, Go 작업 큐와 캐시, Python 오디오 처리 파이프라인, Rust 파형·필터 계산입니다. 스템 분리와 음표 추론에는 사전 학습된 Demucs와 Basic Pitch를 사용하고, 음악 특징 추출에는 librosa를 사용합니다.

## 주요 기능

| 기능             | 설명                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| MP3 / WAV 업로드 | 두 형식의 오디오 파일을 업로드해 비동기 작업으로 처리합니다.                                                                   |
| 6-스템 분리      | Demucs `htdemucs_6s`가 설치된 경우 보컬, 드럼, 베이스, 기타, 피아노, 기타(Other)로 분리합니다.                                 |
| 음악 정보 분석   | `librosa` 기반으로 길이, BPM, 비트 그리드, 키/모드, 크로마 기반 코드 타임라인을 계산합니다.                                    |
| MIDI 파일 생성 | 로컬 Basic Pitch와 드럼 타격 검출로 음표가 있는 파트별 MIDI 및 전체 멀티트랙 MIDI를 생성합니다. |
| DAW형 플레이어   | 스템별 음소거·솔로·볼륨·팬, 파형 레인, 재생 위치, 메트로놈과 코드 표시를 제공합니다.                                           |
| 라이브러리       | 브라우저 로컬 저장소를 이용해 작업 이름, 폴더, 고정 상태를 유지하고 이전 완료 작업을 다시 불러옵니다.                          |
| 내보내기         | Instrumental, 전체·선택 믹스, 개별 스템, 스템 ZIP을 WAV·MP3·FLAC·M4A로 내보냅니다.                                          |
| 저장 공간 최적화 | 분리된 PCM WAV를 보존하고, MP3·FLAC·M4A는 다운로드할 때 생성합니다.                            |
| 안전한 대체 동작 | 분리 실패 시 원인을 표시하고, 원본의 BPM·키·코드 분석은 계속합니다.                                                      |

## 로컬에서 체험하기

### 요구 사항

- macOS, Linux 또는 Windows 환경
- Python 3.11 (`start.command` 사용 시)
- Node.js 20 이상 및 npm
- `ffmpeg` (libmp3lame 포함) — MP3 변환, 오디오 믹스, FLAC·M4A 내보내기에 사용

### 전체 기능 시연 (macOS)

프로젝트 최상위에서 실행합니다. 처음 실행할 때 FFmpeg와 선택 분석 패키지 설치, Demucs 모델 준비 안내를 따릅니다. 업로드 창에서 MIDI 생성을 켜거나 끌 수 있습니다. [수동 설치 방법](#권장-분석-도구-설치)

```bash
MUSIC_ENABLE_DEMUCS=1 ./start.command
```

1. `http://localhost:8282`에서 짧은 MP3·WAV를 업로드하고 **Standard** 품질로 분석합니다.
2. 여섯 개 스템의 파형과 코드 타임라인이 표시되면 보컬이나 드럼을 솔로로 재생하고, 타임라인을 눌러 원하는 구간으로 이동합니다. 곡 분석은 라이브러리에서 선택한 노래 바로 아래에 표시됩니다.
3. **결과 다운로드**에서 각 파트의 WAV·MP3·MIDI를 받거나 **전체 ZIP**을 선택합니다. 기존 믹스와 스템 ZIP은 **믹스 · 선택한 파트 · 다른 형식**에 있습니다.

기본 Render 배포는 BPM·키·코드 분석을 제공하며 Demucs는 비활성화되어 있습니다. [배포 설정](#배포)

런처를 종료하면 이 스크립트가 시작한 서버도 함께 종료됩니다.

### 수동 실행

백엔드와 프론트엔드를 각각 별도 터미널에서 시작할 수 있습니다.

```bash
# 터미널 1 — Backend
cd backend
python3.11 -m venv .venv311
source .venv311/bin/activate
python -m pip install -r requirements.txt -r requirements-optional.txt
uvicorn app.main:app --reload --port 8000
```

```bash
# 터미널 2 — Frontend
cd frontend
npm install
npm run dev
```

브라우저에서 [http://localhost:8282](http://localhost:8282)을 엽니다. 개발 서버는 `/api` 요청을 `http://localhost:8000`으로 전달합니다.

### 권장 분석 도구 설치

정확한 변환과 실제 스템 분리·분석·MIDI 추출을 사용하려면 다음을 설치하세요.

```bash
# macOS 예시
brew install ffmpeg

# 활성화한 Python 가상환경에서, 프로젝트 최상위 기준
pip install -r backend/requirements-optional.txt
```

macOS Apple Silicon에서는 Python 3.11과 네이티브 arm64 PyTorch를 사용합니다. `start.command`는 가상환경에 필요한 패키지가 없으면 설치 여부를 묻고, Demucs 실행과 모델 캐시를 확인합니다. `htdemucs_6s`는 첫 분리 작업에서 모델을 내려받으므로 인터넷과 캐시 저장 공간이 필요합니다. 모델을 먼저 준비하려면 다음을 실행하세요.

```bash
backend/.venv311/bin/python -c 'from demucs.pretrained import get_model; print(get_model("htdemucs_6s").sources)'
```

### 나머지 스템의 악기 후보

라이브러리에서 곡을 선택하면 **곡 분석 → 나머지 · 악기 후보**에 스트링, 신스, 관악기(금관·목관), 오르간 중 감지된 후보가 신뢰도순으로 표시됩니다. **스템만 분리**에서는 감지를 건너뜁니다. 이전 작업은 곡 메뉴의 **곡 다시 분석**으로 저장된 `other.wav`를 분석할 수 있습니다. 악기 후보는 MIDI 음색이나 스템 파일을 바꾸지 않습니다.

- 선택 패키지(`backend/requirements-optional.txt`)의 LiteRT로 YAMNet을 로컬에서 실행합니다. 소리가 있는 나머지 스템을 처음 분석할 때 [모델 약 4 MB](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite)를 내려받아 검증한 뒤 `backend/storage/models/yamnet.tflite`에 저장합니다. `MUSIC_APP_DATA_DIR`을 설정하면 해당 경로 아래의 `models/`를 사용합니다. 오디오는 전송하지 않습니다.
- 오프라인 환경에서는 먼저 모델을 위 위치에 준비하고 `HF_HUB_OFFLINE=1`로 실행하세요. 모델을 준비할 수 없어도 다른 분석은 계속됩니다. 설치와 모델을 확인한 뒤 **곡 다시 분석**으로 재시도할 수 있습니다.
- 신뢰도는 소리가 있는 구간 중 각 악기군의 점수가 높은 상위 5%(보통 4~8개 구간)의 평균입니다. 정답 확률이나 음량 비율을 뜻하지 않습니다. 10% 미만과 한 구간에서만 튀는 점수는 제외하고 60% 미만은 **낮음**으로 표시합니다. 분리 과정에서 다른 스템으로 빠진 소리는 놓칠 수 있고 신스 패드와 관악기처럼 음색이 비슷하면 혼동할 수 있습니다.
- 분석 API와 `analysis.json`의 `other_instruments`에 상태와 `candidates` 목록이 담깁니다. 각 항목은 `instrument`와 0~1 범위의 `confidence`를 제공합니다. 감지를 생략한 경우 값은 `null`입니다.

### 로컬 MIDI 분석과 다운로드

- Python 3.11 환경에서 위 두 requirements 파일을 모두 설치합니다. Basic Pitch 0.4.0은 가중치를 패키지에 포함합니다. Demucs는 준비 명령 또는 첫 실행에서 가중치를 내려받고 기본적으로 `~/.cache/huggingface/hub` 또는 `~/.cache/torch/hub/checkpoints`에 저장합니다. Docker의 기본 캐시 위치는 `/app/storage/models`입니다. MLX는 별도 캐시를 사용합니다.
- 모델을 준비한 뒤 `HF_HUB_OFFLINE=1 ./start.command`로 Hugging Face의 온라인 확인을 생략할 수 있습니다. 분리와 전사는 서버에서 로컬로 실행하며 외부 추론 API를 호출하지 않습니다. Demucs 프로세스는 같은 엔진·장치로 연속 작업할 때 모델을 유지하고 장치 변경·취소·실패 시 재시작합니다. CUDA는 자동 감지하며 Mac은 분리 엔진에서 MPS나 MLX를 선택할 수 있습니다.
- **MIDI 생성**은 기본으로 켜져 있습니다. 끄면 음악 정보와 오디오만 생성합니다. **스템만 분리**는 음악 정보도 생략합니다. 이전의 `MUSIC_FAST_UPLOAD` 설정은 사용하지 않습니다. API에서 `midi=true`이면 시간 기준을 얻기 위해 음악 분석도 진행합니다.
- 각 파트는 실제 음표가 있을 때만 `vocals.mid`, `bass.mid`, `guitar.mid`, `drums.mid`, `piano.mid`, `other.mid`로 저장합니다. **전체 MIDI**는 성공한 파트만 모은 `all_tracks.mid`입니다. **박자 정렬**은 같은 이름에 `_quantized`가 붙습니다. **전체 ZIP**은 `GET /api/jobs/{job_id}/export/stems?mode=results`에서 WAV 6개, MP3 6개, 생성된 MIDI, analysis.json을 제공합니다.
- 분석 응답에서 각 스템의 `midi_status`는 `ready`, `empty`, `failed`, `disabled` 중 하나입니다. `note_count`, `midi_reason`, `midi_url`, `quantized_midi_url`과 전체 링크 `all_midi_url`, `quantized_all_midi_url`을 확인할 수 있습니다. 검증할 수 없는 예전 MIDI는 숨기며 기존 오디오는 유지합니다.

#### 타이밍과 정확도

SMF Type 1, 960 PPQ를 사용합니다. 모든 트랙은 WAV의 0초부터 시작하고 끝의 쉼표까지 같은 길이를 유지합니다. 각 파일의 첫 트랙에 곡 전체의 평균 템포와 박자를 기록합니다. 정렬 버전은 측정한 인접 비트 사이의 16분음표와 셋잇단음표 중 가까운 위치로 어택을 이동합니다. 이동 한도는 35ms와 한 박의 7.5% 중 작은 값입니다. 음 길이는 가능한 한 보존하며 같은 음의 재타격 시 앞 음을 줄입니다.

보컬은 가사 없는 단선율입니다. 베이스는 어택과 기본음·배음의 세기를 대조합니다. 두 파트에서 안정적인 피치 변화만 ±2반음 벤드로 기록합니다. 기타·피아노·Other는 동시 발음과 재타격을 허용합니다. 드럼은 주파수 대역별 어택과 감쇠로 킥·스네어·닫힌/열린 하이햇을 추정해 GM 채널 10에 기록합니다. 타브악보는 필요하지 않습니다.

곡 메뉴의 **곡 다시 분석**은 저장된 6개 스템을 합쳐 BPM·키·코드를 다시 계산합니다. 기존 MIDI와 스템은 유지됩니다. 스템이 없으면 원본을 다시 업로드하세요. 수동 보정값은 유지되므로 새 자동 분석값을 보려면 보정을 복원하세요.

**BPM·키·코드 후보 비교와 수정**

라이브러리에서 **곡 분석 → 분석 비교 및 수정**을 엽니다. 이전 곡은 **곡 다시 분석**으로 새 후보와 점수를 계산합니다. 개별 구간을 누르면 해당 시점으로 이동합니다.

- **BPM**은 믹스와 드럼에서 비트 간격 평균, 회귀값, 자기상관과 타격 간격을 비교합니다. 반속·배속 구분이 어려우면 후보를 함께 표시합니다. 구간별 추정치가 10% 이상 벌어지면 템포 목록을 제공합니다. MIDI는 기존 단일 템포와 초 단위 시간 기준을 유지합니다.
- **키**는 튜닝을 보정한 믹스·반주·베이스의 크로마를 사용합니다. KK와 Temperley의 추천 키와 평균 상관도 상위 3개를 비교하고, 구간별로 유력한 키가 달라지면 전조 가능성을 표시합니다.
- **코드**는 비트와 화성 변화 시점, 베이스 음, 앞뒤 진행을 함께 고려합니다. 축소된 타임라인은 대표 코드를 표시할 수 있습니다. **코드와 후보**에서 짧은 구간을 포함한 전체 목록과 대안을 확인하세요. `N`은 코드를 정하기 어려운 구간입니다.
- **신뢰도**는 0~1의 추정 점수입니다. 정답 확률로 해석하지 마세요. 비트가 적거나 분석 방법이 서로 다른 결과를 내면 점수가 낮아집니다. 키와 코드는 상위 후보가 비슷해도 낮아집니다. BPM·키는 0.60 미만, 코드는 0.70 미만이면 낮음으로 표시합니다.

BPM이나 키를 수정하고 저장하면 이 브라우저에서 해당 곡을 다시 열 때도 유지됩니다. BPM을 비우거나 키를 자동으로 선택하면 해당 항목만 복원됩니다. **자동 분석값 복원**은 둘 다 초기화합니다. 표시와 메트로놈에 적용되며 오디오, 코드, MIDI와 서버 내보내기는 바뀌지 않습니다. [점수 산식·비교 평가·보정 방법과 한계](backend/music-evaluation.md)

물음표와 `uncertain`은 불확실한 추정입니다. 박자 후보는 3/4와 4/4이며 불명확하면 4/4를 씁니다. 템포 미검출 시 120 BPM을 시간 변환 기준으로만 쓰고 정렬하지 않습니다. 코드 후보 점수가 0.7 미만이면 물음표를 표시합니다. 녹음별로 반속·배속, 템포 변화, 왜곡 기타, 약한 악기, 누음과 겹치는 타격에 오차가 생깁니다. 신호 세기와 상관도 필터는 누음을 완전히 제거하지 못하며 조용한 파트가 빠질 수 있습니다.

Other에서 현악기가 감지되면 상대적으로 약한 드럼·기타 트랙을 로컬 YAMNet으로 한 번 더 확인합니다. 오케스트라·현악 소리나 드럼 트랙의 박수가 반복 감지되는 구간에서 MIDI 오탐을 줄입니다. 실제 연주가 함께 감지된 구간은 유지합니다. 약한 연주가 누락되거나 누음이 남을 수 있습니다. 분류기를 사용할 수 없으면 기본 전사를 계속합니다. 이미 내보낸 MIDI와 스템 오디오는 바뀌지 않습니다.

#### 검증 재실행

```bash
cd backend
source .venv311/bin/activate
python -m unittest discover -s tests -v
python tests/verify_downloads.py http://127.0.0.1:8000/api/jobs/JOB_ID
```

마지막 명령의 JOB_ID는 완료된 작업 ID로 바꿉니다. FluidSynth가 설치된 경우 `--source /path/song.mp3 --soundfont /path/GM.sf2`를 추가하면 두 버전을 임시 WAV로 합성하고 크로마 코사인 유사도와 양방향 50ms 이내 어택 일치율을 출력합니다. 정답 악보가 없어도 음높이 분포와 타이밍의 유사성을 점검할 수 있습니다.

### MIDI 모드와 피아노 롤

**USB MIDI 건반 연결** — Chrome에서 HTTPS 또는 localhost로 접속합니다. MIDI 모드 상단의 **MIDI 입력 검색**을 누르고 사이트의 MIDI 접근을 허용한 뒤 **MIDI 입력 선택**에서 건반을 고릅니다. 연결하거나 분리하면 목록이 자동으로 갱신됩니다. 선택한 건반을 분리하거나 MIDI 모드를 나갔다면 다시 선택하세요. 권한을 거부했다면 사이트 설정에서 MIDI를 허용하고 **MIDI 재시도**를 누르세요. 장치나 권한 없이도 파일을 편집할 수 있습니다.

**실시간 건반 연주** — MIDI 파일을 열고 트랙 이름이나 레인을 누르세요. **전체 합주**에서는 피아노 롤의 **음표 추가 트랙** 목록에서 연주할 트랙을 고릅니다. 상단 화살표 옆에 대상 트랙이 표시됩니다. **연주 소리 켜기**가 보이면 눌러 오디오를 활성화하세요.

곡을 재생하면서 화음이나 같은 음을 반복해서 연주할 수 있습니다. 모든 입력 채널은 선택한 트랙의 음색을 사용하며, 드럼 트랙은 GM 드럼 배치를 따릅니다. 건반 강세와 트랙 볼륨, 음소거·솔로, 전체 볼륨이 적용됩니다. 장치나 대상 트랙을 바꾸면 누르고 있던 음이 멈춥니다. 녹음을 시작하기 전에는 연주해도 편집본이 바뀌지 않습니다.

**MIDI 건반 녹음**

1. **내 편집본**에서 입력 장치와 대상 트랙을 선택하고 재생 위치를 정합니다.
2. **녹음 타이밍**에서 기본값인 **원본 연주 타이밍**을 유지하거나 **박자 정렬**을 선택합니다. 박자 정렬은 피아노 롤의 **격자**에서 고른 일반 또는 셋잇단 간격을 사용합니다. 수동 편집용 자석을 꺼도 적용됩니다.
3. **카운트인**을 없음·1마디·2마디 중에서 고르고 **녹음 시작**을 누릅니다. 시작 위치의 박자표와 BPM에 맞춰 클릭이 울리고 남은 박 수가 표시됩니다. 카운트인 중 누른 건반은 기록되지 않습니다. 이때 **녹음 중지**를 누르면 취소됩니다.
4. **녹음 중**이 표시되면 연주합니다. 곡이 끝나도 녹음은 계속됩니다. **녹음 중지**를 누르면 누르고 있던 음까지 종료하고 피아노 롤에 추가합니다. 입력 장치가 바뀌거나 연결이 끊기거나 대상 트랙을 바꿔도 원래 트랙에 녹음이 반영됩니다.
5. 선택된 음표의 시작 틱·길이·Velocity를 확인하고 **저장** 또는 **전체 MIDI**를 누릅니다.

**정렬과 겹침** — 템포 변화를 반영해 연주 시각을 틱으로 변환합니다. 박자 정렬은 시작점만 가장 가까운 격자로 옮기며 길이(틱)와 Velocity는 유지합니다. 박자표가 바뀌면 그 지점부터 격자를 다시 계산합니다. 최종 위치에서 같은 트랙의 같은 높이 음이 겹치면 기존 음표를 보호하고 새 음표를 제외합니다. 새 음표끼리 겹치면 먼저 처리한 음을 유지합니다. 제외한 개수는 화면에 표시합니다. 다른 높이의 화음과 끝·시작이 맞닿는 음은 허용합니다.

**녹음 실행 취소** — **실행 취소** 한 번으로 녹음 전 편집본과 음표 선택, 대상 트랙, 재생 위치를 복원합니다. **다시 실행**은 이후 격자를 바꿨더라도 처음 반영한 결과를 복원합니다. 취소했거나 추가된 음표가 없는 녹음은 이력을 만들지 않습니다.

프로젝트 루트에서 `npm --prefix frontend ci`를 실행하고 개발 서버를 다시 시작하거나 빌드하세요. 편집과 Web Audio 재생은 브라우저에서 처리하며, 샘플을 설치한 뒤에는 인터넷 연결이나 외부 추론 API가 필요 없습니다.

**악기 음색**은 트랙의 음색 메뉴에서 고릅니다. 피아노·기타·베이스·스트링·신스 계열 14개 음색과 채널 10의 GM 드럼 47음(35~81)을 로컬 샘플로 재생합니다. 음높이와 피치 벤드는 재생 속도에, 강세(Velocity)는 음량에 반영됩니다. 록·전자·브러시 드럼 등 샘플이 없는 음색이나 제때 불러오지 못한 음은 기존 합성기로 재생합니다. MIDI 파일에는 샘플 오디오가 포함되지 않아 다른 플레이어에서는 음색이 다를 수 있습니다.

음색 메뉴 옆의 **듣기**를 누르면 선택한 음색으로 짧은 예제 음표나 드럼 패턴을 들을 수 있습니다. **중지**를 누르거나 다른 트랙을 미리 들으면 이전 예제가 멈춥니다. 미리듣기는 곡의 재생 위치와 편집 기록을 바꾸지 않습니다. 트랙의 볼륨·음소거·솔로와 관계없이 MIDI 모드의 **전체 볼륨**으로 조절합니다.

선택 패키지 [soundfont-for-samplers 0.0.3](https://www.npmjs.com/package/soundfont-for-samplers/v/0.0.3)은 Frank Wen의 [FluidR3](https://sources.debian.org/src/fluid-soundfont/3.1-6/COPYING/)를 사용합니다. 다운로드는 약 104 MiB, 설치 후 약 124.5 MiB입니다. `npm run dev`와 `npm run build`는 시작 전에 MP3 355개와 MIT 라이선스 고지를 `frontend/public/midi-samples/`에 준비합니다. 배포 시 `dist/midi-samples/`(약 7.1 MiB)에 있는 `LICENSE.txt`도 함께 제공하세요.

상단의 **전체 볼륨**은 모드별로 조절합니다. 음원 모드에서는 스템과 메트로놈에, MIDI 모드에서는 샘플·합성음과 비교 음원에 적용됩니다. 모드를 오가도 각 모드의 값이 유지됩니다.

1. **음원 모드**에서 MIDI 생성이 끝난 곡을 고르고 **MIDI 모드**로 전환합니다. 원래 타이밍의 전체 MIDI가 열립니다. 곡이 없어도 **가져오기**로 표준 MIDI Type 0·1 파일을 열 수 있습니다. PPQ 방식, 8 MB 이하만 지원합니다. 박자 정렬본도 다운로드 후 가져올 수 있습니다.
2. 상단 타임라인에서 악기별 MIDI 음표 미리보기를 확인합니다. 트랙 이름이나 색이 있는 레인을 누르면 하단 피아노 롤에 그 트랙만 표시됩니다. **전체 합주**로 모든 트랙을 다시 표시합니다. 상단 시간 눈금자를 눌러 재생 위치를 옮길 수도 있습니다. 트랙 영역과 피아노 롤 사이의 조절선을 위아래로 끌면 높이가 바뀝니다. 조절선에 초점을 둔 상태에서 ↑·↓ 키로도 조절할 수 있습니다. 드럼은 채널 10의 킥·스네어·하이햇 등으로 표시됩니다. 마디·박자와 시간을 표시하는 눈금자를 눌러 이동합니다. 피아노 롤에 키보드 초점이 있을 때 Space로 재생·일시정지를 전환합니다. 트랙 선택은 피아노 롤에 표시할 음표를 바꿉니다. S가 모두 꺼져 있으면 음소거되지 않은 트랙을 함께 재생합니다. M은 음소거, S는 단독 재생입니다. 피아노 롤의 **축소**를 누르면 더 넓은 시간 범위를 볼 수 있습니다. **곡 전체 보기**는 창 너비에 맞춰 곡 전체를 표시합니다.
3. 음표 중앙을 끌어 위치와 음높이를, 양쪽 끝을 끌어 길이를 바꿉니다. 빈 곳을 더블클릭하거나 연필로 추가합니다. 합주에서는 연필 옆에서 추가할 트랙을 선택하세요. 자석으로 격자 맞춤을 끄거나 1/4~1/32와 셋잇단음표를 지정합니다. 격자를 바꿔도 기존 음은 유지됩니다.
4. Shift를 누르고 클릭하거나 영역을 끌어 여러 음을 선택합니다. 하단에서 시작 틱·길이·음높이를 직접 입력하거나 선택 전체에 Velocity를 적용합니다. Ctrl/Cmd+A·C·V로 전체 선택·복사·재생 위치에 붙여넣기, Delete로 삭제, Ctrl/Cmd+Z와 Shift+Ctrl/Cmd+Z로 실행 취소·다시 실행이 가능합니다.
5. **자동 분석**과 **가져온 원본**은 읽기 전용입니다. **내 편집본**에서 **저장** 또는 Ctrl/Cmd+S를 누르면 이 브라우저에 저장됩니다. 같은 곡을 다시 열거나 상단 목록에서 고릅니다. 트랙 다운로드 버튼 또는 **전체 MIDI**로 현재 버전을 내보냅니다. 음원 모드의 ZIP과 자동 분석은 바뀌지 않습니다.

**비교 재생과 보관** — MIDI 생성을 켜고 업로드한 원음과 직접 연결한 음원, 저장한 프로젝트는 같은 브라우저와 사이트 주소의 IndexedDB에 보관됩니다. **원음**, **MIDI**, **함께**는 파일 시작을 0초로 공유합니다. 예전 곡이거나 저장 공간이 부족하면 원음 대신 **스템 믹스**가 표시될 수 있습니다. **음원 연결**로 같은 길이와 시작점을 가진 WAV·MP3를 선택하세요. 브라우저가 디코딩할 수 있는 형식이어야 합니다. 편집기 휴지통은 로컬 편집본과 비교 음원을 지웁니다. 라이브러리에서 곡을 삭제해도 해당 로컬 데이터가 삭제됩니다. 브라우저 데이터 삭제 또는 주소 변경 전에 MIDI를 내려받으세요.

**규격과 한계** — 내보내기는 Type 1이며 입력 PPQ와 템포·박자 변경, 채널, 프로그램, 피치 벤드를 유지합니다. 다채널 트랙은 채널별로 나뉩니다. 단독으로 울리는 음에 연결된 벤드는 음표를 따라가고, 화음의 벤드는 원래 채널 시간에 남습니다. 음색 변경은 해당 트랙의 프로그램 변경을 대체하며 볼륨은 CC7에 반영됩니다. M/S는 모니터링용입니다. 간이 합성기는 모든 GM 음색이나 페달·이펙트 메시지를 정밀하게 재현하지 않습니다. 같은 트랙에서 같은 높이의 음이 겹치는 편집은 제한됩니다.

루트에서 `npm --prefix frontend run build`로 빌드하고 Node.js 22.6 이상에서 `npm --prefix frontend run test:midi`로 편집·내보내기·재가져오기를 검증할 수 있습니다.

## 사용 방법

1. 업로드 창에서 Standard 또는 High Quality를 고르고 MP3/WAV 파일을 선택한 뒤 **분석 시작**을 누릅니다. Standard는 shifts 1·overlap 0.25, High Quality는 shifts 3·overlap 0.50으로 분리합니다. High Quality는 처리 시간이 길고 개선 폭은 곡마다 다릅니다.
2. 분리 상태를 확인합니다. 분리에 실패한 곡은 오류와 BPM·키·코드 분석을 볼 수 있습니다. 스템 재생과 스템 내보내기는 6개 스템이 모두 준비된 곡에서 사용할 수 있습니다.
3. 내보내기에서 출력 형식을 고른 뒤 **Instrumental 다운로드**, 전체 믹스, 개별 스템 또는 **6개 스템 ZIP 다운로드**를 사용합니다. Instrumental은 보컬을 제외한 5개 스템을 합성합니다. 스템 합이 피크 한도를 넘을 때만 전체에 같은 감쇠를 적용합니다. 내보내기에는 플레이어의 Solo·Mute·Volume·Pan 설정이 적용되지 않습니다.
4. DAW 편집에는 샘플 정렬을 유지하는 WAV 또는 FLAC을 사용하세요. WAV는 모델이 생성한 24비트 PCM을 그대로 제공하고, FLAC은 같은 PCM 샘플을 압축합니다. AAC로만 저장된 이전 작업은 그대로 변환할 수 있으며 손실된 신호는 복원할 수 없습니다. 이전 작업의 파형은 새로 분리할 때 생성됩니다.

### 문제 해결

| 증상 | 확인 방법 |
| --- | --- |
| 스템이 표시되지 않음 | 작업 화면의 분리 오류를 확인하고, Demucs 활성화 여부와 `htdemucs_6s` 모델 설치 상태를 확인합니다. 분리에 실패해도 원본 BPM·키·코드 분석은 계속 시도합니다. |
| MIDI가 표시되지 않음 | 내보내기에서 파트별 사유를 확인하세요. 모델 오류가 있으면 같은 가상환경에 requirements-optional.txt를 설치하고 서버를 재시작합니다. 이전 형식 작업은 다시 업로드해야 합니다. |
| MP3 업로드 또는 믹스 내보내기 실패 | 백엔드를 실행하는 환경에서 `ffmpeg -version`을 실행해 FFmpeg가 설치되어 있고 PATH에서 찾을 수 있는지 확인합니다. |

## 시스템 아키텍처

아래는 로컬 하이브리드 모드의 구조입니다. 독립 FastAPI 모드에서도 같은 Python 파이프라인과 작업 저장 형식을 사용합니다.

```mermaid
flowchart TD
    UI["React / TypeScript multitrack player"] <-->|"Upload, status, playback, export"| API["Go HTTP API / job queue"]
    API <-->|"Unix socket"| Worker["Python audio worker"]
    Worker --> FFmpeg["FFmpeg decoding / export"]
    Worker --> Demucs["Demucs six-stem separation / MLX, MPS, CPU"]
    Worker --> Librosa["librosa tempo, key, chords"]
    Worker --> MIDI["Basic Pitch MIDI transcription"]
    Worker --> Rust["Rust waveform peaks / harmonic filtering"]
    Worker --> Store["Local storage / analysis JSON, WAV, MIDI"]
    API <--> Store
```

| 설계 선택 | 이유와 구현 |
| --- | --- |
| Go API + Python 워커 | 스트리밍 업로드, 동시 작업 수 제한, 상태 조회, 오디오 구간 전송을 API에서 처리합니다. 추론과 분석은 기존 오디오·ML 라이브러리를 사용할 수 있도록 Python에 둡니다. |
| Rust DSP + librosa | 프로파일링에서 시간이 많이 걸린 하모닉 분리의 중앙값 필터와 PCM 파형 피크 계산을 Rust로 처리합니다. STFT, 크로마 등 음악 특징 추출은 librosa를 사용합니다. |
| 스템별 재생 동기화 | 재생 가능한 첫 스템의 시계를 기준으로 타임라인을 갱신합니다. 작은 오차는 재생 속도로 보정하고, 오차가 75ms를 넘으면 재생 위치를 맞춥니다. 파형 SVG 경로는 파형 데이터나 길이가 바뀔 때만 다시 계산합니다. |
| 단계별 캐시 | 입력 해시·엔진·모델·품질로 스템을 식별합니다. BPM·키·코드 분석은 별도로 캐시하며, 실제 MIDI는 같은 스템 WAV를 재사용하고 모델 정보와 체크섬이 일치할 때 재사용합니다. |

## 성능 검증

아래 성능 수치는 이번 MIDI 전사 변경 전의 측정값입니다.

Rust 하모닉 필터, Core ML MIDI 배치 추론, MIDI 캐시를 추가하기 전후를 비교했습니다. Apple M5 16GB에서 같은 합성 MP3를 MLX Standard와 실제 Basic Pitch MIDI 설정으로 처리한 결과입니다. 시간은 업로드부터 완료까지 3회 측정한 중앙값이며, 캐시 미적중은 기존 결과를 삭제한 뒤 다시 실행해 측정했습니다.

| 음원 길이 | 최적화 전 · 캐시 미적중 | 최적화 후 · 캐시 미적중 | 단축률 | 캐시 적중 전 → 후 |
| --- | ---: | ---: | ---: | ---: |
| 1분 | 7.84초 | 4.65초 | 40.7% | 2.30 → 0.27초 |
| 3분 | 17.81초 | 14.89초 | 16.4% | 9.03 → 0.66초 |
| 5분 | 36.35초 | 29.73초 | 18.2% | 18.88 → 0.94초 |

5분 음원의 캐시 미적중 실행에서 하모닉 필터링은 16.31초에서 1.59초로, Basic Pitch 추론은 6.09초에서 2.45초로 줄었습니다. 최적화 후에도 MIDI 후처리에는 10.76초가 걸렸습니다.

검증 입력의 BPM·키·코드·파형은 일치했고 스템 WAV와 MIDI는 바이트 단위로 일치했습니다. 이 비교의 범위는 합성 음원에서의 처리 시간과 최적화 전후 결과 일치 여부입니다. [실험 조건·첫 실행과 단계별 측정](backend/README.md#hybrid-pipeline-optimization)

## 결과물과 저장 위치

작업마다 `backend/storage/jobs/<job_id>/` 아래에 다음 결과가 생성됩니다. 배포 환경에서는 `MUSIC_APP_DATA_DIR`로 저장 위치를 바꿀 수 있습니다.

```text
backend/storage/jobs/<job_id>/
├── job.json                # 작업 상태와 경고
├── analysis.json           # BPM, 키, 코드, 파형, asset URL
├── stems/
│   ├── vocals.wav          # 분리 성공 시 24-bit PCM
│   ├── drums.wav
│   ├── bass.wav
│   ├── guitar.wav
│   ├── piano.wav
│   └── other.wav
└── midi/
    ├── vocals.mid
    ├── drums.mid
    ├── bass.mid
    ├── guitar.mid
    ├── piano.mid
    ├── other.mid
    ├── all_tracks.mid
    └── *_quantized.mid
```

분리 모델은 자체 샘플레이트와 채널 구성으로 출력합니다. 현재 모델에서 스테레오 44.1kHz 24비트 WAV 6개는 곡 1분당 약 95MB를 사용합니다. 변환 중간 파일과 내보내기 임시 파일은 정리되며, 저장된 WAV는 라이브러리에서 곡을 삭제할 때 제거됩니다.

분리와 분석 품질은 원본 믹스, 설치된 모델과 도구, 컴퓨팅 자원에 따라 달라집니다. 코드·키 추정과 자동 MIDI는 창작/편곡의 출발점으로 확인하고, 상업적·정밀 작업 전에는 귀로 검토하세요.

## 하이브리드 백엔드 실행

```bash
brew install go rust
MUSIC_BACKEND=hybrid ./start.command
```

Go 1.24 이상과 Rust가 있으면 실행 스크립트가 Go API, Rust 파형 실행 파일과 Rust DSP 라이브러리를 빌드합니다. 이미 빌드한 파일도 사용할 수 있습니다. 기본 실행 모드는 사용 가능한 하이브리드 백엔드를 선택하고, 준비가 되지 않은 경우 기존 FastAPI로 실행합니다. `MUSIC_BACKEND=python ./start.command`로 FastAPI를 직접 선택할 수 있습니다. 브라우저 주소는 [localhost:8282](http://localhost:8282/)입니다. 기존 백엔드가 8000번 포트에서 실행 중이면 종료한 뒤 모드를 변경하세요.

| 위치 | 역할 |
| --- | --- |
| `backend/go` | 공개 HTTP API, 스트리밍 업로드, 제한된 작업 큐, 중복 감지, 캐시 목록, 취소·삭제, 오디오 범위 전송, DAW용 WAV ZIP |
| `backend/rust` | PCM WAV 파형 피크와 Harmonic 필터의 중앙값 계산 |
| `backend/app/hybrid_worker.py` | 전용 Unix 소켓에서 처리 요청을 받는 Python 워커 |
| `backend/app/processor.py`, `separation.py`, `mlx_stems.py` | 디코딩, Demucs MLX·MPS·CPU, librosa BPM·키·코드, Basic Pitch |
| `backend/app/exports.py` | FFmpeg 믹스와 포맷 변환, 이전 형식·FLAC·M4A ZIP |
| `backend/app/main.py` | 기존 FastAPI 실행 모드와 공유 내보내기 API |

Go와 Python은 같은 저장소의 `job.json`과 결과 파일을 사용합니다. Unix 소켓의 처리 요청에는 작업 ID와 캐시 목록이 전달됩니다. Rust 파형 실행 파일은 WAV 경로를 받아 피크를 JSON으로 돌려줍니다. Python 분석 워커는 Rust DSP 라이브러리에서 Harmonic 필터의 두 중앙값 계산을 실행합니다. STFT, 마스크, 역변환과 Chroma는 librosa가 처리합니다. Rust 라이브러리를 불러올 수 없으면 librosa가 필터링 전부를 처리합니다.

저장소에는 한 번에 서버 하나만 연결할 수 있습니다. Go는 기본 작업자 1개를 사용하며 `MUSIC_JOB_WORKERS`와 `MUSIC_MAX_PENDING_JOBS`로 한도를 조정할 수 있습니다. 16GB 시스템에서 긴 곡을 동시에 여러 개 분리할 때의 메모리 피크는 별도 측정이 필요합니다. 실행 중 파일 삭제는 409를 반환합니다. Go에서 작업을 취소하려면 다음 API를 사용합니다. 대기 작업은 즉시 취소되며, 실행 중 작업은 추론·DSP 프로세스 정리 또는 Python 분석 단계의 종료 후 상태가 갱신됩니다.

```bash
curl -X POST http://127.0.0.1:8000/api/jobs/JOB_ID/cancel
```

스템 캐시와 BPM·키·코드 캐시는 별개입니다. 분석 캐시 v5는 입력, 분석 라이브러리 버전, 실제 스템 분리 캐시 키를 함께 확인합니다. 분리 실패 시 원본만 분석한 결과는 스템 기반 결과와 따로 관리합니다. Basic Pitch는 같은 Python 워커에서 요청 간 모델을 공유합니다. Basic Pitch 0.4.0의 Core ML 경로는 한 번에 최대 8개 입력 창을 추론하고, 배치 실행에 실패하면 기존 단일 창 경로로 다시 시도합니다. 동일한 WAV를 재사용할 때는 모델·의존성 정보와 파일 체크섬이 일치하는 실제 MIDI도 재사용합니다.

`MUSIC_PARALLEL_ANALYSIS=long`은 120초 이상에서 원본 음악 분석과 스템 분리를 겹쳐 실행합니다. 120초 미만은 원본 분석을 분리 후 시작합니다. `0`으로 순차 실행을 강제하고 `1`로 모든 길이에 병렬 실행을 선택할 수 있습니다. 기존 Docker·Render 구성은 FastAPI를 계속 사용합니다.

## Apple Silicon 가속

업로드 창의 분리 엔진에서 **PyTorch MPS** 또는 **Fast · MLX**를 선택할 수 있습니다. 서버 기본값은 기존 PyTorch 경로입니다. Standard와 High Quality는 어느 엔진에서도 같은 shifts와 overlap 설정을 사용합니다. 가속 엔진을 실행하거나 결과를 검증하는 데 실패하면, 오류를 표시하고 같은 품질 설정으로 PyTorch CPU에서 다시 시도합니다.

PyTorch MPS는 기존 PyTorch 가상환경을 사용합니다. 새 환경에서 Fast · MLX를 준비하려면 별도의 가상환경에 검증한 버전을 설치합니다.

```bash
python3.11 -m venv backend/.venv-mlx
backend/.venv-mlx/bin/python -m pip install 'demucs-mlx==1.6.1'
```

첫 MLX 분리에서는 `htdemucs_6s`의 별도 가중치를 내려받습니다. 기본 위치는 `~/.cache/demucs-mlx`입니다. **스템만 분리**를 선택하면 BPM·키·코드 및 MIDI를 생략합니다. 스템 파형과 내보내기는 사용할 수 있습니다.

같은 입력·엔진·모델·품질로 완료된 WAV가 남아 있으면 새 작업에서 이를 재사용합니다. 파일 이름이나 분석·MIDI 옵션이 바뀌어도 이미 분리된 WAV는 재사용할 수 있습니다. 각 항목은 라이브러리에서 개별 삭제할 수 있습니다.

### 프로젝트 경량화

Apple M5 16GB의 개발 환경에서 프로젝트 디스크 사용량이 **2,243.4 MiB → 2,190.1 MiB**로 줄었습니다. 사용하지 않던 Essentia를 제거해 Python 환경을 약 47.2 MiB 줄였고, 배포용 Go 실행 파일은 9.82 MiB에서 6.76 MiB로 줄였습니다. 모델 캐시와 기존 작업 파일은 재사용합니다.

프론트엔드는 모달과 타임라인을 분리하고, 재생 중 같은 스템의 SVG 파형을 다시 계산하지 않도록 정리했습니다. 1440px·1280px에서 화면 캡처 10쌍이 픽셀 단위로 일치했고, 기준 작업과 스템 WAV·MIDI도 바이트 단위로 일치했습니다. 시작 시간, 60·180·300초 처리 결과와 메모리 교차 측정은 [경량화 검증](backend/README.md#project-footprint-validation)을 참고하세요.

### 이전 엔진 비교 벤치마크

같은 60초 합성 MP3로 테스트했습니다. 전체 처리 시간은 업로드 대기열과 다운로드를 제외하고 WAV 변환부터 결과 저장까지이며, 실제 Basic Pitch 추출을 포함했습니다. 첫 작업은 새 앱 프로세스 기준이며, 가중치와 운영체제의 GPU 캐시가 준비된 상태에서 측정했습니다.

| 처리 단계 | 변경 전 CPU 첫 작업 / 반복 | 변경 후 MLX 첫 작업 / 반복 |
| --- | ---: | ---: |
| MP3 → WAV | 0.09초 / 0.06초 | 0.08초 / 0.06초 |
| 분리 전체 (모델 시작·추론·WAV 저장·검증) | 13.69초 / 13.43초 | 2.90초 / 2.71초 |
| BPM·키·코드 및 스템 파형 | 3.50초 / 1.95초 | 3.41초 / 1.79초 |
| 실제 MIDI 추출 | 3.24초 / 2.21초 | 3.31초 / 2.16초 |
| 결과 저장 | 0.002초 / 0.002초 | 0.002초 / 0.002초 |
| 전체 작업 | 20.52초 / 17.65초 | 9.71초 / 6.72초 |
| Instrumental WAV 내보내기 | 0.13초 / 0.13초 | 0.12초 / 0.12초 |

별도 추론 벤치마크는 같은 입력의 WAV와 Standard 설정을 사용했습니다. 첫 추론과 같은 프로세스 내 반복 두 번의 중앙값을 측정했습니다. 메모리는 macOS `/usr/bin/time -l`의 프로세스 최대 메모리 풋프린트입니다.

| 엔진 | 모델 로드 | 첫 추론 | 모델 준비 후 반복 | 최대 메모리 |
| --- | ---: | ---: | ---: | ---: |
| PyTorch CPU | 0.24초 | 12.14초 | 13.49초 | 2.14 GiB |
| PyTorch MPS | 0.19초 | 10.29초 | 5.96초 | 3.89 GiB |
| MLX FP32 | 0.11초 | 7.88초 | 2.59초 | 5.07 GiB |

세 엔진 모두 6개 스테레오 44.1kHz 24비트 PCM WAV를 채널당 2,646,000샘플로 출력했습니다. Standard에서 CPU 스템과 비교한 파형 SNR은 MPS 96.9–123.4dB, MLX 44.1–60.9dB였습니다. High Quality에서 같은 시프트 시드로 비교한 MLX 결과는 49.7–61.3dB였으며, 6개 파일의 길이와 포맷도 일치했습니다. SNR은 CPU 출력을 기준으로 한 파형 일치도입니다.

MLX의 스템 전용 작업은 2.81초, 재사용한 스템 전용 API 요청은 0.32초였습니다. 180초 음원은 MLX에서 7.03초, 최대 6.56 GiB로 분리했습니다. 이 수치는 기존 작업별 프로세스 구조에서 측정했습니다. 모델 최초 다운로드 속도, 실제 Suno 음원의 청감 품질, 최대 길이 20분의 메모리 사용량은 미검증입니다.

초기 하이브리드 전환의 60초·180초 비교와 API 처리량은 [백엔드 벤치마크](backend/README.md#hybrid-release-validation)를 참고하세요.

## 환경 변수

| 이름                 | 기본값            | 설명                                                                                                                       |
| -------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `MUSIC_STEM_BITRATE` | `256k` | 개별 스템 및 믹스 MP3·M4A 비트레이트 |
| `MUSIC_EXPORT_BITRATE` | 스템 비트레이트와 동일 | 믹스·Instrumental MP3·M4A에 적용할 비트레이트 |
| `MUSIC_ENABLE_DEMUCS` | 로컬 `1` / Docker·Render `0` | 분리 활성화 |
| `MUSIC_DEMUCS_DEVICE` | 미지정 | CUDA가 있으면 자동 선택하며 CPU 강제 시 cpu 지정 |
| `MUSIC_SEPARATION_ENGINE` | `torch` | 서버 기본 엔진. `torch`, `mps`, `mlx` |
| `MUSIC_MLX_PYTHON` | `backend/.venv-mlx/bin/python` | 별도 MLX 가상환경의 Python 경로 |
| `DEMUCS_MLX_CACHE_DIR` | `~/.cache/demucs-mlx` | MLX 가중치 저장 경로 |
| `MUSIC_DEMUCS_REPO` | 모델 기본 캐시 | 이미 준비한 Demucs 모델 저장소 경로 |
| `MUSIC_DEMUCS_TIMEOUT_SECONDS` | `3600` | 모델 준비와 분리의 최대 실행 시간 |
| `MUSIC_MAX_UPLOAD_MB` / `MUSIC_MAX_DURATION_SECONDS` | `150` / `1200` | 업로드 최대 크기와 오디오 최대 길이 |
| `MUSIC_BACKEND` | `auto` | 로컬 실행 모드. `auto`, `hybrid`, `python` |
| `MUSIC_JOB_WORKERS` | `1` | Go 백엔드에서 동시에 실행하는 작업 수 |
| `MUSIC_MAX_PENDING_JOBS` | `8` | 실행 중인 작업을 포함한 최대 대기열 크기 |
| `MUSIC_APP_DATA_DIR` | `backend/storage` | 업로드 파일과 작업 결과를 저장할 디렉터리입니다.                                                                           |
| `CORS_ORIGINS`       | localhost만 허용  | 쉼표로 구분한 배포 프론트엔드 origin입니다. 예: `https://your-frontend.example.com`.                                             |

전체 MIDI 추출 모드로 백엔드를 실행하는 예시입니다.

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

## API 요약

| 메서드   | 경로                                     | 용도                                                     |
| -------- | ---------------------------------------- | -------------------------------------------------------- |
| `GET`    | `/api/health`                            | 서버 상태 확인                                           |
| `POST`   | `/api/jobs`                              | multipart `file`, 선택적 `quality`·`engine`·`music_analysis`·`midi`로 작업 생성 |
| `GET`    | `/api/jobs`                              | 저장된 작업 목록 조회                                    |
| `GET`    | `/api/jobs/{job_id}`                     | 진행 상태·경고 조회                                      |
| `GET`    | `/api/jobs/{job_id}/analysis`            | 완료된 분석 데이터 조회                                  |
| `GET`    | `/api/jobs/{job_id}/assets/{asset_path}` | stem 또는 MIDI 에셋 내려받기                             |
| `GET`    | `/api/jobs/{job_id}/export/mix`          | 전체 스템 믹스 내보내기. `format=wav\|mp3\|flac\|m4a`                                  |
| `GET`    | `/api/jobs/{job_id}/export/stems`        | 반복 `stem` 파라미터, `mode=mix\|single\|zip\|results`, `format=wav\|mp3\|flac\|m4a`. ZIP에서 스템을 생략하면 전체 내보내기               |
| `GET` | `/api/jobs/{job_id}/export/instrumental` | 보컬을 제외한 5개 스템 믹스. 기본 형식은 WAV |
| `POST` | `/api/jobs/{job_id}/cancel` | Go 백엔드에서 대기 또는 실행 중인 작업 취소 |
| `DELETE` | `/api/jobs/{job_id}`                     | 작업 결과와 업로드 원본 삭제                             |

## 배포

예시 배포 구성은 프론트엔드를 원하는 정적 호스팅 서비스에, 오디오 처리 백엔드를 Render Docker Web Service에 두는 방식입니다.

1. Render에서 `render.yaml`을 사용해 `backend/Dockerfile` 기반 서비스를 만듭니다.
2. Render의 `CORS_ORIGINS`에 프론트엔드의 실제 origin을 설정합니다.
3. 선택한 호스팅 서비스에 프론트엔드를 배포하고 다음 빌드 환경 변수를 설정합니다.

```bash
VITE_API_BASE=https://your-backend-domain.onrender.com
```

기본 Render 설정은 BPM·키·코드 분석을 제공하고 Demucs는 비활성화합니다. 업로드 한도는 40MB·5분이며, 실행 중 및 대기 중인 작업을 합해 최대 2개를 받습니다. 분리가 필요한 자체 Docker 환경에서는 `--build-arg INSTALL_AUDIO_MODELS=1`로 이미지를 빌드하고 `MUSIC_ENABLE_DEMUCS=1`로 실행하세요. 모델 캐시와 `/app/storage`의 영구 디스크를 지정하고, 해당 환경에서 처리 시간과 메모리 사용량을 측정하세요.

Render의 FastAPI는 단일 Uvicorn 프로세스에서 분석 작업을 하나씩 처리합니다. 기다리는 작업은 삭제로 취소할 수 있고, 실행 중인 작업을 삭제하면 409를 반환합니다. 서버 재시작으로 작업이 중단되면 작업 화면에 표시됩니다.

## 프로젝트 구조

```text
backend/
├── go/                     # Go API, 작업 큐, 캐시, 파일 제공과 WAV ZIP
├── rust/                   # WAV 파형 DSP 및 Harmonic 중앙값 필터
├── app/hybrid_worker.py    # Go 백엔드의 Python 추론 워커
├── app/main.py             # FastAPI 모드 및 공유 API
├── app/processor.py        # 변환·분리·MIDI와 작업 오케스트레이션
├── app/stem_worker.py      # 엔진별 Demucs 모델 재사용
├── app/transcription.py    # 누음 판정, 음표와 드럼 타격 검출
├── app/midi.py             # 개별·멀티트랙 MIDI와 박자 정렬
├── tests/                  # 오류 처리 및 다운로드·렌더링 검증
├── app/music_analysis.py   # BPM·키·코드 분석
├── app/exports.py          # 믹스·개별 스템·ZIP 내보내기
├── requirements.txt        # 필수 Python 의존성
└── requirements-optional.txt
frontend/
├── src/App.tsx             # DAW 스타일 작업 화면
├── src/ModalLayer.tsx      # 추가·업로드·내보내기 모달
├── src/Timeline.tsx        # 탐색, 파형, 코드 타임라인
├── src/api.ts              # 백엔드 API 클라이언트
└── src/styles.css          # Tailwind CSS v4 및 파형·타임라인 스타일
start.command               # 로컬 원클릭 실행 스크립트
render.yaml                 # Render 배포 설정
```

프론트엔드는 React 18, TypeScript, Vite와 Tailwind CSS v4를 사용합니다. Tailwind는 Vite 플러그인으로 빌드하고, 파형과 타임라인에는 기존 동적 스타일을 사용합니다. 배포 빌드에는 Node.js 20 이상을 사용하세요.

## 개인정보 및 사용 시 유의 사항

- 기본 구성은 외부 유료 음악 분석 API를 호출하지 않습니다.
- 로컬 실행 시 업로드 파일과 결과는 내 컴퓨터의 저장소에 보관됩니다.
- 배포 서버에서는 업로드 파일과 생성물이 서버의 persistent disk에 저장됩니다. 타인의 음악을 업로드하거나 공유할 때는 저작권과 서비스 정책을 지켜야 합니다.
- 이 프로젝트는 MVP입니다. 공개 서비스에 적용하려면 인증, 접근 제어, 업로드 제한, 악성 파일 검사, 백그라운드 작업 처리와 모니터링을 별도로 구성하세요.

## 라이선스

프로젝트 코드는 [PolyForm Noncommercial License 1.0.0](LICENSE)에 따라 제공됩니다. 코드를 재배포할 때 라이선스 원문 또는 공식 URL과 `LICENSE`의 `Required Notice:` 문구를 함께 전달하세요. 업로드 음원과 파생 파일의 이용 및 저장 방식은 [사용 약관](TERMS.md)에서 확인할 수 있습니다. 이전 MIT 배포본의 저작권 및 허가 고지는 [이전 MIT 고지](licenses/legacy-mit/LICENSE)에 있습니다.
