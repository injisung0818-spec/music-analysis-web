import { useEffect, useState } from "react";
import { Cable } from "lucide-react";
import { requestInputs, updateInputs, watchInputs, type InputFailure, type InputSelection } from "./inputs";

const messages: Record<InputFailure, string> = {
  insecure: "MIDI 입력은 HTTPS 또는 localhost에서 사용할 수 있습니다.",
  unsupported: "Web MIDI 미지원 · Chrome에서 열어 보세요.",
  denied: "MIDI 권한 거부 · 사이트 설정에서 허용한 뒤 다시 시도하세요.",
  failed: "MIDI 장치를 검색하지 못했습니다.",
};

export function useInputMenu() {
  const [access, setAccess] = useState<MIDIAccess | InputFailure | "pending">();
  const [{ inputs, selected, lost }, setSelection] = useState<InputSelection>({
    inputs: [], selected: "", lost: false,
  });

  useEffect(() => {
    if (typeof access !== "object") return;
    return watchInputs(access, devices => setSelection(previous => updateInputs(previous, devices)));
  }, [access]);

  async function search() {
    setAccess("pending");
    setAccess(await requestInputs(navigator, window.isSecureContext));
  }

  if (typeof access !== "object") {
    const pending = access === "pending";
    return { input: undefined, menu: <>
      {access !== "unsupported" && access !== "insecure" &&
        <button disabled={pending} onClick={search}><Cable/>{pending ? "검색 중…" : access ? "MIDI 재시도" : "MIDI 입력 검색"}</button>}
      <span role="status">{access && !pending && messages[access]}</span>
    </> };
  }

  const input = inputs.find(device => device.id === selected);
  return { input, menu: <div className="msInput">
    <Cable size={16} aria-hidden/>
    <select aria-label="MIDI 입력 장치" disabled={!inputs.length} value={selected}
      onChange={event => setSelection({ inputs, selected: event.target.value, lost: false })}>
      <option value="">{inputs.length ? "MIDI 입력 선택" : "MIDI 입력 장치 없음"}</option>
      {inputs.map((input, index) => <option key={input.id} value={input.id}>
        {index + 1}. {input.name || input.manufacturer || "MIDI 입력"}
      </option>)}
    </select>
    <span role="status">{lost && "선택 장치 해제됨 · "}{inputs.length ? inputs.length + "대 연결" : "연결 대기"}</span>
  </div> };
}
