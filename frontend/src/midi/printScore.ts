import { engrave, tempoLabel } from "./engrave";
import { validateExport, type ExportScore } from "./scoreExport";
import { footer, gap, header, layout, margin, pageSize, type Paper } from "./printLayout";

export async function printScore(input:ExportScore, format:Paper) {
  validateExport(input);
  const popup = window.open("", "_blank");
  if (!popup) throw Error("인쇄 미리보기를 열려면 이 사이트의 팝업을 허용하세요.");
  popup.opener = null;
  const doc = popup.document;
  const {width,height} = pageSize(format);
  const {title,track,data} = input;
  doc.title = title+" · "+track.name;
  function element<K extends keyof HTMLElementTagNameMap>(tag:K, label="") {
    const el = doc.createElement(tag);
    el.textContent = label;
    return el;
  }
  doc.head.append(element("style",`
    @page { size:${format} portrait; margin:${margin}mm }
    * { box-sizing:border-box }
    body { background:#dbe1e6; margin:0; color:#161d25; font:13px system-ui,sans-serif }
    nav { padding:16px; background:#18222d; color:white; position:sticky; top:0; z-index:1 }
    button { padding:8px 15px; border:0; border-radius:6px; background:#a8eafe; margin-right:18px }
    article { width:${width}px; height:${height-2}px; display:flex; flex-direction:column;
      background:white; margin:16px auto; box-shadow:0 2px 10px #0002; break-inside:avoid }
    article+article { break-before:page }
    header { height:${header}px; flex:none; padding:10px 8px; border-bottom:1px solid #abb5bb }
    h1, h2 { margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
    h1 { font-size:20px } h2 { font-size:14px; font-weight:500 }
    section { display:flex; justify-content:space-evenly; gap:${gap}px; flex:none }
    section+section { margin-top:${gap}px }
    figure { margin:0; flex:none }
    figcaption { padding:5px 8px 0; font-size:12px; overflow-wrap:anywhere }
    svg { display:block; width:100%; height:auto }
    footer { height:${footer}px; margin-top:auto; padding:5px; border-top:1px solid #abb5bb;
      display:flex; justify-content:space-between; font-size:11px }
    aside { position:absolute; left:-100000px; visibility:hidden }
    @media print { nav,aside { display:none } body {background:white} article {margin:0;box-shadow:none} }
  `));
  const nav = element("nav","전체 악보를 준비합니다…");
  const stage = element("aside");
  doc.body.append(nav,stage);
  try {
    const bars:HTMLElement[] = [];
    for (const bar of data.measures) {
      if (popup.closed) return;
      const figure = element("figure");
      const caption = element("figcaption",bar.number+"  ·  "+tempoLabel(bar));
      const drawing = element("div");
      stage.append(figure);
      figure.append(caption,drawing);
      engrave(drawing,bar,data.clef);
      const svg = drawing.querySelector("svg")!;
      figure.style.width = Math.min(width,svg.viewBox.baseVal.width)+"px";
      bars.push(figure);
      if (bars.length%32===0) {
        nav.textContent = `악보 준비 중 · ${bars.length} / ${data.measures.length}마디`;
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    await doc.fonts.ready;
    if (popup.closed) return;
    const sizes = bars.map(el=>({width:el.offsetWidth,height:Math.ceil(el.getBoundingClientRect().height)}));
    const pages = layout(sizes,format);
    pages.forEach((rows,i)=>{
      const page = element("article");
      const top = element("header");
      top.append(element("h1",title),element("h2",track.name));
      page.append(top);
      for (const row of rows) {
        const line = element("section");
        line.append(...row.map(index=>bars[index]));
        page.append(line);
      }
      const bottom = element("footer");
      bottom.append(element("span",data.approximate ? "표시용으로 정렬한 악보 · 원본 MIDI와 차이가 있습니다." : "MIDI 악보"),
        element("span",`${i+1} / ${pages.length}`));
      page.append(bottom);
      doc.body.append(page);
    });
    stage.remove();
    const print = element("button","인쇄 / PDF 저장");
    print.onclick = ()=>popup.print();
    nav.replaceChildren(print,`${format} · 전체 ${bars.length}마디 · PDF는 인쇄 대상에서 ‘PDF로 저장’을 선택하세요. 배율은 기본값을 사용하세요.`);
  } catch (error) {
    if (!popup.closed) popup.close();
    throw error;
  }
}
