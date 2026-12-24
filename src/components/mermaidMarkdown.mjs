let mermaidPromise = null;

export function renderMermaid(id, source) {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid")
      .then(({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
        return mermaid;
      })
      .catch((error) => {
        mermaidPromise = null;
        throw error;
      });
  }

  return mermaidPromise.then(async (mermaid) => {
    const { svg } = await mermaid.render(id, source);
    return svg;
  });
}
