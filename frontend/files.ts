import { strFromU8, unzipSync } from "fflate";
type Located = { locator: string; content: string };
function add(parts: Located[], locator: string, content: string) {
  const text = Array.from(content.trim());
  for (let i = 0; i < text.length; i += 1000) {
    parts.push({ locator, content: text.slice(i, i + 1000).join("") });
  }
}
async function extractPdf(file: File) {
  const pdf = await import("pdfjs-dist");
  const url = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdf.GlobalWorkerOptions.workerSrc = url.default;
  const task = pdf.getDocument({
    data: await file.arrayBuffer(),
    useSystemFonts: true,
  });
  const parts: Located[] = [];
  try {
    const doc = await task.promise;
    if (doc.numPages > 1500) throw Error("页数超过 1500，请分册导入");
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const data = await page.getTextContent();
      const text = data.items
        .map((item) =>
          "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
        )
        .join("");
      add(parts, "第 " + i + " 页", text);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return parts;
}
async function slides(file: File) {
  let bytes = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(f.name)) return false;
      bytes += f.originalSize;
      if (bytes > 32 * 1024 * 1024) throw Error("演示文稿文字数据过大");
      return true;
    },
  });
  const parts: Located[] = [];
  const index = (key: string) => Number(key.match(/\d+/)?.[0]);
  for (const key of Object.keys(files).sort((a, b) => index(a) - index(b))) {
    const xml = new DOMParser().parseFromString(
      strFromU8(files[key]),
      "application/xml",
    );
    const lines = Array.from(
      xml.getElementsByTagNameNS("*", "p"),
      (p) => p.textContent,
    ).join("\n");
    add(parts, "幻灯片 " + index(key), lines);
  }
  return parts;
}
export async function extract(file: File) {
  if (file.size > 48 * 1024 * 1024) throw Error("文件超过 48 MB，请拆分后导入");
  const ext = file.name.split(".").pop()?.toLowerCase();
  let parts: Located[] = [];
  if (ext === "pdf") parts = await extractPdf(file);
  else if (ext === "pptx") parts = await slides(file);
  else if (ext === "vtt" || ext === "srt") {
    const blocks = (await file.text()).replaceAll("\r", "").split(/\n{2,}/);
    blocks.forEach((block) => {
      const lines = block.split("\n");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i !== -1)
        add(
          parts,
          lines[i].split("-->")[0].trim(),
          lines.slice(i + 1).join("\n"),
        );
    });
  } else if (ext === "md" || ext === "txt" || ext === "markdown")
    return { content: await file.text() };
  else throw Error("请选择 PDF、PPTX、TXT、Markdown 或字幕文件");
  if (!parts.length) throw Error("没有提取到可读文字，扫描件请先做文字识别");
  return { parts };
}
