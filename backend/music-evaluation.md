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
