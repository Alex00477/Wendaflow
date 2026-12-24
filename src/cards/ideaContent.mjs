function normalizedText(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

export function ideaDisplayContent(node) {
  const title = String(node?.title || "").trim();
  const content = String(node?.content || "");
  if (!content || normalizedText(content) === normalizedText(title)) {
    return content || title;
  }
  return `${title ? `# ${title}\n\n` : ""}${content}`;
}
