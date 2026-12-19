# BPM·키 평가 / BPM and key evaluation

두 곡의 로컬 스템 6개를 각각 같은 게인으로 합산해 분석했다. 원본과 분리 후 재합성한 신호는 다를 수 있다. 기존 방식은 동일 입력의 비트 간격 평균과 KK 프로필이다.

Each input is the sum of six separated stems at unity gain. Reconstruction can differ from the original recording. The baseline uses the same input with mean beat intervals and the KK profile.

| Recording | Mean BPM | Grid fit | Onset BPM | Selected BPM | KK / Temperley / selected | BPM / key confidence |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| 君の恋人になったら (244.067 s) | 140.10 | 140.10 | 69.84 | 140.10 | F major / F major / F major | 55% / 91% |
| 夏の向こうへ (286.36 s) | 113.12 | 113.45 | 172.27 | 113.12 | D major / D major / D major | 55% / 89% |

[君の恋人になったら — SongBPM](https://songbpm.com/%40back-number/jun-nolian-ren-ninatutara) 및 [Tunebat](https://tunebat.com/Info/-back-number/0k4KaqElLVjdR6sVHPTS6h)의 140 BPM, F major를 비교 기준으로 사용했다. 두 방식 모두 절대 오차 0.10 BPM, 키 일치율 1/1이다. 夏の向こうへ는 녹음 버전과 기준값을 확인할 수 없어 집계에서 제외했다. 이 표본으로 정확도 향상을 입증할 수 없다.

The linked catalog values for the first song are 140 BPM and F major. Baseline and selected estimates both have 0.10 BPM absolute error and match 1/1 reference keys. The second recording lacks a verified version and reference. This sample cannot establish an overall gain.

규칙적인 간격이 80% 이상이고 반복 주기 추정치가 회귀값 또는 그 절반·두 배와 5% 이내로 일치하면 회귀값을 사용한다. 그 외에는 평균을 유지한다. 합성 테스트에서는 120 BPM의 비트 40개 중 하나를 누락했을 때 기존 평균 116.92 BPM을 120 BPM으로 보정했다.

The fitted tempo is used when at least 80% of intervals are regular and onset tempo agrees within 5% at the same, half or double rate. Otherwise the mean is retained. With one missing beat in a synthetic 40-beat sequence at 120 BPM, the estimate improves from 116.92 to 120 BPM.

## 재현 / Reproduce

From backend with the Python environment active, pass WAV files or directories containing the six stem WAVs.

```sh
PYTHONPATH=. python tests/compare_music.py /path/to/stems /path/to/song.wav
python -m unittest discover -s tests -v
```
