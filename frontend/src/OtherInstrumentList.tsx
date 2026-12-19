import type { Analysis } from "./types";

const labels = { strings: "스트링", synth: "신스", winds: "관악기", organ: "오르간" };
const messages = {
  insufficient_audio: "소리가 너무 작거나 짧아 악기를 감지하지 못했습니다.",
  uncertain: "뚜렷한 악기 후보가 없습니다.",
  unavailable: "악기 감지 모델을 준비할 수 없습니다. 설치와 연결 상태를 확인해 주세요.",
  failed: "악기 감지에 실패했습니다. 곡 메뉴에서 다시 분석해 주세요."
};

export function OtherInstrumentList({ result }: { result: Analysis["other_instruments"] }) {
  return (
    <section className="otherInstruments" aria-label="나머지 스템 악기 후보">
      <header>
        <strong>나머지 · 악기 후보</strong>
        {result?.status === "ready" && <span>신뢰도</span>}
      </header>
      {result?.status === "ready" ? (
        <ul>
          {result.candidates.map(({ instrument, confidence }) => {
            const percent = Math.round(confidence * 100);
            return (
              <li key={instrument}>
                <span>{labels[instrument]}</span>
                <span className="tabular-nums">{percent < 60 && <small>낮음 </small>}{percent}%</span>
                <div aria-hidden="true"><div style={{ width: `${percent}%` }} /></div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>{result ? messages[result.status] : "곡 메뉴에서 ‘곡 다시 분석’을 선택하면 악기 후보를 확인할 수 있습니다."}</p>
      )}
    </section>
  );
}
