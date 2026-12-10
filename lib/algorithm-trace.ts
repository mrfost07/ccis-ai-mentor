export type Frame = { caption: string; values: string[]; active: number[] };
export type Trace = { title: string; frames: Frame[] };

export function extractTrace(answer: string) {
  const match = /^\x60{3}trace[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/m.exec(answer);
  if (!match || match[1].length > 4000) return null;
  const [title, ...lines] = match[1].trim().split(/\r?\n/);
  if (!title.trim() || title.length > 100 || lines.length < 2 || lines.length > 20) return null;
  const frames: Frame[] = [];
  for (const line of lines) {
    const parts = line.split("|").map(part => part.trim());
    if (parts.length !== 3) return null;
    const [caption, cells, indices] = parts;
    const values = cells.split(",").map(cell => cell.trim());
    if (!caption || caption.length > 150 || values.length > 16 || values.some(v => !v || v.length > 24)) return null;
    if (indices !== "-" && !/^\d+(\s*,\s*\d+)*$/.test(indices)) return null;
    const active = indices === "-" ? [] : indices.split(",").map(Number);
    if (active.some(i => i >= values.length)) return null;
    frames.push({ caption, values, active });
  }
  return { trace: { title, frames }, block: match[0] };
}

export const exampleTrace: Trace = {
  title: "Bubble sort · example",
  frames: [
    { caption: "Compare 4 and 2.", values: ["4", "2", "3"], active: [0, 1] },
    { caption: "Swap 4 and 2.", values: ["2", "4", "3"], active: [0, 1] },
    { caption: "Compare 4 and 3.", values: ["2", "4", "3"], active: [1, 2] },
    { caption: "Swap 4 and 3.", values: ["2", "3", "4"], active: [1, 2] },
    { caption: "Compare 2 and 3. The array is sorted.", values: ["2", "3", "4"], active: [0, 1] },
  ],
};
