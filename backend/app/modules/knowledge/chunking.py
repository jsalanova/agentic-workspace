"""Split markdown into code-safe, overlapping chunks that preserve heading context."""
import re
from typing import List, Tuple

MAX_CHARS = 900
OVERLAP = 120
MIN_MERGE_CHARS = 180
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_LOW_SIGNAL_HEADINGS = {"source", "sources", "references", "further reading", "related"}


def _split_blocks(lines: List[str]) -> List[str]:
    """Split section lines into atomic blocks without breaking fenced code blocks or Markdown tables."""
    blocks: List[str] = []
    buf: List[str] = []
    in_code = False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            buf.append(line)
            continue
        if in_code:
            buf.append(line)
            continue
        if not stripped:
            if buf:
                blocks.append("\n".join(buf).strip())
                buf = []
        else:
            buf.append(line)
    if buf:
        blocks.append("\n".join(buf).strip())
    return [b for b in blocks if b]


def _cut_long_block(block: str) -> List[str]:
    """Split an oversized block near line or word boundaries with overlap, always respecting MAX_CHARS."""
    out: List[str] = []
    remaining = block
    while len(remaining) > MAX_CHARS:
        window = remaining[:MAX_CHARS]
        cut = max(window.rfind("\n"), window.rfind(" "))
        if cut < MAX_CHARS // 2:
            cut = MAX_CHARS
        piece = remaining[:cut].rstrip()
        if piece:
            out.append(piece)
        step = max(1, cut - OVERLAP)
        remaining = remaining[step:].lstrip()
    if remaining:
        out.append(remaining)
    return out


def chunk_markdown(text: str) -> List[Tuple[str, str]]:
    """Return (heading, chunk_text) pairs.

    Preserves fenced code blocks, merges tiny sub-sections when safe, skips citation-only `## Source` stubs
    when other content exists, and splits long paragraphs at natural boundaries with overlap.
    """
    sections: List[Tuple[int, str, List[str]]] = [(0, "", [])]
    in_code = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
        m = None if in_code else _HEADING.match(line)
        if m:
            level = len(m.group(1))
            title = m.group(2).strip()
            sections.append((level, title, []))
        else:
            sections[-1][2].append(line)

    # Track parent heading for deeper sub-headings (level >= 3 under level 2).
    raw_sections: List[Tuple[int, str, List[str]]] = []
    parent_h2 = ""
    for level, title, lines in sections:
        blocks = _split_blocks(lines)
        if level == 2:
            parent_h2 = title
        if not blocks:
            continue
        display_heading = f"{parent_h2} › {title}" if (level >= 3 and parent_h2 and title) else title
        raw_sections.append((level, display_heading, blocks))

    # Drop standalone citation-only `Source` sections when the document has real body sections.
    if len(raw_sections) > 1:
        filtered = [s for s in raw_sections if s[1].lower() not in _LOW_SIGNAL_HEADINGS]
        if filtered:
            raw_sections = filtered

    # Merge tiny sibling subsections (e.g., short ### notes) into previous chunk under the same parent H2.
    chunks: List[Tuple[str, str]] = []
    for level, heading, blocks in raw_sections:
        current = ""
        for block in blocks:
            if len(block) > MAX_CHARS:
                if current:
                    chunks.append((heading, current))
                    current = ""
                for part in _cut_long_block(block):
                    chunks.append((heading, part))
            elif current and len(current) + len(block) + 2 > MAX_CHARS:
                chunks.append((heading, current))
                current = block
            else:
                current = (current + "\n\n" + block) if current else block
        if current:
            if (
                chunks
                and level >= 3
                and len(current) < MIN_MERGE_CHARS
                and chunks[-1][0].split(" › ")[0] == heading.split(" › ")[0]
                and len(chunks[-1][1]) + len(current) + len(heading) + 6 <= MAX_CHARS
            ):
                prev_h, prev_t = chunks[-1]
                sub_label = heading.split(" › ")[-1]
                chunks[-1] = (prev_h, f"{prev_t}\n\n{sub_label}: {current}")
            else:
                chunks.append((heading, current))
    return chunks
