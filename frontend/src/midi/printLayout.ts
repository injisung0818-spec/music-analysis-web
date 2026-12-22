export const paper = {A4:[210,297], Letter:[215.9,279.4]} as const;
export type Paper = keyof typeof paper;
export const margin = 12;
export const gap = 10;
export const header = 72;
export const footer = 26;
type Size = {width:number; height:number};

export function pageSize(format:Paper) {
  const [width,height] = paper[format].map(mm=>Math.floor((mm-2*margin)*96/25.4));
  return {width,height,available:height-header-footer-2};
}

// Each entry includes the tempo heading and the SVG's measured ledger-line bounds.
// Never fragment a measure between two rows or pages.
export function layout(sizes:Size[], format:Paper) {
  const {width,available} = pageSize(format);
  const pages:number[][][] = [];
  let page:number[][] = [], row:number[] = [];
  let used = 0, rowWidth = 0, rowHeight = 0;
  function finishRow() {
    if (!row.length) return;
    if (used+rowHeight > available) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(row);
    used += rowHeight+gap;
    row = [];
    rowWidth = rowHeight = 0;
  }
  sizes.forEach((size,index)=>{
    if (!(size.width>0 && size.width<=width && size.height>0 && size.height<=available))
      throw Error((index+1)+"마디를 용지에 배치할 수 없습니다.");
    if (rowWidth+size.width>width) finishRow();
    row.push(index);
    rowWidth += size.width+gap;
    rowHeight = Math.max(rowHeight,size.height);
  });
  finishRow();
  if (page.length) pages.push(page);
  return pages;
}
