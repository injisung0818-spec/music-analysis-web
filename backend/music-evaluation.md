# 음악 분석 평가 / Music analysis evaluation

## 합성 음원 / Synthetic fixtures

| 분석 방식 / Analyzer | BPM MAE ↓ | 반속 / Half ↓ | 배속 / Double ↓ | 키 / Key ↑ | 코드 시간 일치 / Chord overlap ↑ | 경계 / Boundary F1 ↑ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v4 · `04594ea6` | 8.528 | 1/12 | 0/12 | 11/12 | 72.40% | 0.548 |
| v5 · 믹스만 / mix only | 0.057 | 0/12 | 0/12 | 12/12 | 92.64% | 0.910 |
| v5 · 믹스와 개별 트랙 / mix and isolated tracks | 0.041 | 0/12 | 0/12 | 12/12 | 99.49% | 1.000 |

동일한 24비트 길이의 합성 진행을 12개 조성·속도 조합으로 만들었다. 각 입력은 60~204 BPM 범위의 고정 템포이며, 누락 타격, 짧은 경과 코드, 엇박 변화, 지속음과 튜닝 편차를 포함한다. 개별 트랙은 생성 시점의 깨끗한 신호이므로 분리 모델의 누음이나 실제 연주를 대표하지 않는다. 개선 전후 BPM 평균 절대 오차 차이 대부분은 204 BPM을 102.13에서 204.05로 바로잡은 한 건에서 나왔다. 이 건을 제외한 11개 입력의 평균 오차는 0.043에서 0.040 BPM으로 바뀌었다. 배속 오류는 양쪽 모두 없어 감소 여부를 판단할 수 없다.

The same deterministic 24-beat pattern is rendered in 12 key/tempo combinations, with a missed hit, a passing chord, syncopation, a sustained competing pitch and tuning offsets. The tracks are clean synthesis components. There is no Demucs bleed or performance variation. One 204 BPM example accounts for most of the MAE reduction (102.13 to 204.05 BPM). Excluding it, MAE changes from 0.043 to 0.040. Neither version produced a double-time error. These development fixtures cannot establish real-world accuracy.

- BPM MAE averages absolute errors in BPM. Half and double count estimates within 4% of 0.5× and 2× reference tempo, respectively.
- Key requires exact tonic and mode. Chord overlap divides the total time with the correct root and quality by total reference time across all clips.
- Boundary F1 pairs changes one-to-one within ±100 ms, excluding song edges. It measures timing independently of labels. Tempo changes and modulation have separate regression tests.

## 저장 곡 / Stored recordings

동일한 6개 스템을 같은 게인으로 합산했다. 재합성한 믹스는 원본과 다를 수 있다. v5는 개별 스템도 참조한다.

Both versions analyzed the same unity-gain reconstruction from each song's six stems. The reconstruction may differ from the original. v5 also uses individual stems.

| Recording | v4 BPM | v5 BPM | v5 alternative | Key, both | v5 BPM / key score |
| --- | ---: | ---: | ---: | --- | --- |
| 君の恋人になったら (244.067 s) | 140.10 | 140.10 | 70.05 | F major | 0.41 / 0.87 |
| 夏の向こうへ (286.36 s) | 113.12 | 170.37 | 85.18 | D major | 0.55 / 0.89 |

첫 곡의 기존 비교값은 140 BPM, F장조다. 두 방식 모두 절대 오차 0.10 BPM, 키 일치 1/1이다. 이 곡으로 반속 모호성 처리도 조정했으므로 독립 평가로 볼 수 없다. 두 번째 곡은 기준값 미확인으로 집계에서 제외했다. 두 곡 모두 코드 정답이 없다.

The project previously used 140 BPM and F major for the first song from [SongBPM](https://songbpm.com/%40back-number/jun-nolian-ren-ninatutara) and [Tunebat](https://tunebat.com/Info/-back-number/0k4KaqElLVjdR6sVHPTS6h). Both versions have 0.10 BPM error and one matching key. The ambiguity rule was adjusted on this recording. The second song lacks a verified reference. Neither has annotated chords.

## 점수의 의미 / Scores

후보 점수는 같은 항목 안에서 후보의 적합도를 비교한다. 신뢰도는 분석 근거가 얼마나 뚜렷한지 0~1로 요약한다. 현재 점수는 정답 확률로 보정되지 않았다. 휴리스틱 가중치와 임계값은 추가 데이터로 검증해야 한다.

Candidate scores rank alternatives within a task. Confidence measures strength of evidence on a 0–1 scale. All weights and thresholds are heuristic and require validation.

- **BPM** — 각 소스의 자기상관과 연속 타격 간격 일치도에 각각 0.38, 회귀와 평균 일치에 0.16과 0.08을 둔다. 비트 수와 규칙성에 따라 소스별 가중치를 정한다. 보통 드럼 가중치는 1.5배다. 규칙적인 믹스와 드럼이 반속·배속으로 갈리면 이 가중치를 빼고 믹스에 0.20을 가산해 정규화한다. 비트 수, 규칙성, 1위 점수와 격차를 반영하며 모호성이나 큰 구간 차이가 있으면 신뢰도를 최대 0.55로 둔다.
- **Key** — 반주가 있으면 믹스와 반주를 35:65로 섞고 여기에 베이스를 15% 반영한다. 24개 조성에서 두 프로필의 평균 상관도와 1·2위 격차를 0.15로 나눈 값 중 작은 쪽을 쓴다. 프로필 불일치 시 최대 0.50, 전조 가능성이 있으면 최대 0.55다.
- **Chord** — 정규화한 크로마와 템플릿 유사도에 확장 코드 감점과 베이스 근음 가중치 0.12를 적용한다. 구간 길이와 변경 비용 0.035를 고려해 전체 진행을 고른다. 선택 코드의 시간 가중 점수와 차순위 대비 격차를 0.10으로 나눈 값 중 작은 쪽을 사용한다. `N`의 신뢰도는 0이다.

Tempo combines periodicity and attack spacing (0.38 each), regular grid fit (0.16) and mean agreement (0.08). Regularity and sample count weight each source. A stable mix grid in octave conflict replaces the usual 1.5× drum weight with a normalized 0.20 mix preference. Confidence includes support, margin, regularity and beat count. Ambiguity and large local differences cap it at 0.55. Local estimates use roughly 12-second windows and omit weak windows.

Key uses a 35:65 mix/accompaniment blend where available, then 15% bass. Confidence takes the smaller of mean KK/Temperley correlation and the top-two gap divided by 0.15. Profile disagreement caps it at 0.50. Different local keys scoring at least 0.60 across roughly 16-second windows flag possible modulation and cap global confidence at 0.55. Short changes may be missed. A local chord can resemble a key change.

Chords use cosine fit, quality penalties and a 0.12 bass-root adjustment. A duration-weighted path pays 0.035 per change. Confidence takes the smaller of the selected label's time-weighted fit and its lead over the strongest alternative divided by 0.10. Scores are clipped to [0, 1]. Unresolved chords score zero. Inversions and chords outside the template set can be mislabeled.

## 재현과 보정 / Reproduction and calibration

저장소 루트에서 Python 환경을 활성화하고 실행한다. 합성 WAV는 임시 폴더에서만 생성한다. Run from the repository root with the Python environment active.

```sh
baseline=$(mktemp -d)
git archive 04594ea6 backend/app | tar -x -C "$baseline"
cd backend
PYTHONPATH="$baseline/backend" python tests/evaluate_music.py
PYTHONPATH=. python tests/evaluate_music.py --mix-only
PYTHONPATH=. python tests/evaluate_music.py
PYTHONPATH=. python tests/compare_music.py /path/to/stems /path/to/song.wav
python -m unittest discover -s tests -v
```

정답이 있는 곡만 JSONL에 한 줄씩 기록한다. `analysis`는 JSONL 파일 기준 경로다. 일부 항목만 정답이 있으면 나머지는 생략한다. 보정용 곡과 검증용 곡은 분리한다.

```json
{"analysis":"song/analysis.json","truth":{"bpm":120,"key":"C major","chords":[{"start":0,"end":2,"label":"C"}]}}
```

Run `python tests/calibrate_music.py /path/to/labels.jsonl` from `backend`. Supply one song per line, using paths relative to the manifest and omitting unannotated tasks. Each included task needs varying scores and both hits and misses. The tool fits separate isotonic curves for BPM (±4%), exact key and chord labels weighted by annotated overlap. It emits knots for interpolation, without modifying the app or cache. Validate on separate songs before adopting a curve. No curve is enabled by default.

## 실제 곡 통합 평가 (#17)

기준은 `ceae8040`, macOS 27.2.1, Python 3.11.15, Node 24.18, MLX htdemucs_6s 표준 품질이다.
각 발췌본 전체를 새 작업 디렉터리에서 두 번 처리했다. 분리 시 무작위 이동 때문에 음표 수와 경계가 달라질 수 있다.

| 입력 | BPM · 키 추정 | 분리 및 악기 감지 | MIDI 음표 수 (1차 → 2차) |
| --- | --- | --- | --- |
| Choice, 25.026초 | 136.15 · D major | 드럼과 베이스 외 4개 스템은 −86 dBFS 이하, Other 분석 신호 부족 | 드럼 98 → 96, 베이스 66 → 65, 나머지 0 |
| Hungarian Dance No. 5, 45.845초 | 97.72 → 97.55 · G minor | Other에서 strings 0.5645 → 0.543 | Other 477 → 483, 드럼 95 → 98, 기타 123 → 120, 베이스 2 → 3, 보컬 0 → 3, 피아노 0 |

Choice 2차의 드럼과 베이스 RMS는 각각 −32.6, −28.7 dBFS였다. 현악 합주 1차의 Other, 기타, 드럼은 각각 −23.2, −33.3, −39.6 dBFS였다. 현악기 소리가 다른 파트로 분리되면서 드럼과 기타 음표가 대량 생성되는 문제를 [#21](https://github.com/injisung0818-spec/music-analysis-web/issues/21)에 등록했다. RMS는 채널 전체 평균 제곱으로 계산한 신호 크기다. 원본 개별 트랙이 없어 같은 스템 안의 누음 비율은 알 수 없다.

**정답이 있는 비교군** — 위 저장 곡 섹션의 SongBPM·Tunebat 비교값이 있는 君の恋人になったら만 집계했다. 저장된 6개 스템을 `tests/compare_music.py`로 다시 분석해 140.10 BPM(기준 140, 절대 오차 0.10, ±1 BPM 이내 1/1), F major(일치 1/1)를 얻었다. 기존 MIDI 5개 파트의 편집·왕복도 통과했다. 원본 재분리를 생략한 개발용 비교군이므로 독립 정확도로 일반화할 수 없다. Choice는 박자 배율과 조성 정답이 없고, 현악 합주판은 가변 템포이며 작품명에 적힌 F♯ minor가 녹음의 실음 조성인지 확인되지 않아 두 곡 모두 정확도 분모에서 제외했다.

### 원본 대비 음표 경계

Choice 원본 믹스에서 100 ms Hann 창을 50 ms씩 옮기며 저역 기본음과 배음의 전환을 보고 첫 3.76초의 베이스 9개를 수동 근사했다. 스네어는 2.5~10 kHz 대역 10 ms RMS 피크와 중역 어택을 참고해 반복되는 강박 14개를 표시했다. `tests/choice-markers.json`의 배열은 0부터 세는 채널, MIDI 음높이, 시작 초, 선택적 종료 초 순서다. 표시 순으로 같은 채널·음높이에서 ±100 ms 이내 가장 가까운 시작점을 한 번씩만 연결했다. 아래는 재가져온 파일에서 측정한 평균 절대 오차다.

| 형식 | 베이스 시작 ms (1차 → 2차) | 베이스 종료 ms | 스네어 시작 ms |
| --- | ---: | ---: | ---: |
| 원본 타이밍 | 29.65 → 27.75 | 127.61 → 52.25 | 2.76 → 2.76 |
| 박자 정렬 | 33.51 → 33.51 | 71.46 → 54.73 | 17.64 → 17.64 |

각 실행에서 두 형식 모두 9/9, 14/14가 연결됐다. 이는 표시한 구간의 매칭 수이며 추가 오탐을 벌점으로 처리하지 않는다. 예를 들어 1차 원본에서 첫 베이스가 0.197초에 둘로 나뉘어 첫 조각의 종료만 비교했다. 드럼 길이는 타격의 실제 감쇠 시간을 나타내지 않아 제외했다. 수동 경계의 불확실성이 있으므로 소수점은 집계 표기이며 측정 정밀도를 뜻하지 않는다. 현악 합주에는 음표별 기준이 없다.

### 재현

프로젝트 의존성과 로컬 모델을 준비하고 저장소 루트에서 Python 가상환경을 활성화한다. 예제 다운로드에는 인터넷이 필요하며 이후 분석과 전사는 로컬에서 실행한다. MLX 외 환경에서는 지원하는 엔진으로 바꾸고 결과에 명시한다.

```sh
npm --prefix frontend ci
export PYTHONPATH="$PWD/backend" MUSIC_SEPARATION_ENGINE=mlx
work=$(mktemp -d)
for song in choice brahms; do
  src=$(python -c 'import librosa, sys; print(librosa.ex(sys.argv[1], hq=True))' "$song")
  for n in 1 2; do
    out="$work/$song-$n"
    python backend/tests/run_recording.py "$src" "$out" || exit 1
    if [ "$song" = choice ]; then
      node frontend/scripts/check-recording.mjs "$out" backend/tests/choice-markers.json || exit 1
    else
      node frontend/scripts/check-recording.mjs "$out" || exit 1
    fi
  done
done
```

`evaluation.json`에 입력 SHA-256, 분석 요약과 RMS가 남는다. 원본과 박자 정렬 각각의 개별 파일과 합본을 편집기 코드로 열고 다시 저장해 채널·프로그램·PPQ·템포·음표 위치·길이·강세를 비교한다. 각 파트에서 피아노롤 오른쪽 끝 드래그 로직으로 음표 하나를 1틱 줄인 뒤 합본을 다시 열어 확인한다. 두 곡 모두 1차와 2차가 통과했다. 화면 포인터 조작과 브라우저 다운로드는 이 검사에 포함하지 않는다.

음원은 배포하지 않는다. Choice는 [Admiral Bob feat. Snowflake](http://dig.ccmixter.org/files/admiralbob77/61638)의 곡을 Brian McFee가 드럼과 베이스로 편집한 비상업용 발췌본이다(출처 표기 CC BY-NC 3.0). [US Army Strings의 Brahms 연주](https://musopen.org/music/43805-hungarian-dance-no-5-in-f-sharp-minor-woo-1-string-orchestra-arr/)는 퍼블릭 도메인이다. 출처는 `librosa.util.example_info`에서 확인할 수 있다.

## Other 스템 후속 조사

[악기별 추가 분리 실험과 채택 판단 (#18)](other-separation.md)에서 현악과 트럼펫의 누음, 합산 오차와 처리 비용을 비교했다.

## 현악 합주의 드럼·기타 전사 오탐 수정 (#21)

같은 WAV에 기본 검사만 적용한 결과와 추가 검사까지 적용한 결과를 비교했다. 원본 녹음, MLX 표준 분리 설정과 입력 해시는 #17과 같다. 첫 두 행은 #17에서 저장한 스템이고 세 번째는 새로 분리한 결과다. 수치는 음표 수이며 현악 합주의 드럼·기타 출력을 오탐으로 간주했다.

| 실행 | 드럼 전 → 후 | 기타 전 → 후 |
| --- | ---: | ---: |
| Brahms 1 | 95 → 36 | 123 → 80 |
| Brahms 2 | 98 → 39 | 120 → 88 |
| Brahms 3 | 91 → 32 | 119 → 60 |

1. #17의 실행기로 스템을 생성한다. 같은 작업의 `stems/*.wav`를 이름별로 모아 `app.transcription.screen`을 한 번 실행한다. 기본 결과와, Other에 strings 후보가 있을 때 `filter_string_bleed`를 거친 결과를 각각 `analyze_part`에 전달한다. 같은 BPM과 박자 정보로 `write_midis`를 호출해 두 타이밍 형식의 개별 MIDI를 비교한다.
2. Choice 두 실행에서 드럼 98개와 96개, 저장된 두 곡에서 기타 4,094개와 5,023개 및 드럼 2,178개와 2,125개가 유지됐다. 각 대조군의 해당 MIDI 파일은 전후 바이트가 같았다. 이는 기존 전사와의 일치 여부이며 악보 기준 정확도는 아니다.
3. 추가 검사가 실제로 실행되는 약한 연주도 확인했다. 첫 Brahms의 Other, 첫 Choice의 드럼, 저장 곡 君の恋人になったら의 기타에서 각각 첫 24초를 잘라 전체 샘플 표준편차를 0.08, 0.02, 0.02로 조절하고 PCM16 스테레오 WAV로 저장했다. 세 스템을 함께 검사한 결과 드럼 90개와 기타 405개의 시작·종료·음높이·강세가 모두 유지됐다. 이 실험은 분리 이후의 검사만 평가한다.

기본 검사는 곡 전체 상관도를 사용하므로 짧은 누음과 박수를 놓칠 수 있다. 추가 검사는 공통 기준으로 정규화한 RMS 시계열의 L2 노름이 Other의 절반 미만인 파트에만 적용한다. 겹치는 두 창에서 현악·오케스트라 또는 드럼 트랙의 박수 점수가 0.04 이상이며 목표 악기 점수의 두 배 이상이면 해당 구간을 제외한다. 목표 악기 점수가 0.04 이상인 창이 겹치면 그 창을 우선 보존한다. 기준값은 휴리스틱이다. 불확실한 구간의 음표와 일부 오탐은 남으며, 현악기와 함께 연주된 약한 악기가 인식되지 않으면 실제 음표도 누락될 수 있다.
