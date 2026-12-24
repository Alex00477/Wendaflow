const SVG_DATA_PREFIX = "data:image/svg+xml;base64,";

export function svgToDataUrl(svg) {
  const value = String(svg ?? "");
  if (typeof TextEncoder !== "undefined" && typeof btoa === "function") {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return SVG_DATA_PREFIX + btoa(binary);
  }
  return SVG_DATA_PREFIX + Buffer.from(value, "utf8").toString("base64");
}
