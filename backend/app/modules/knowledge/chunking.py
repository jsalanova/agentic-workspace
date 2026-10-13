"""Split markdown into overlapping chunks that keep their nearest heading."""
import re
from typing import List, Tuple

MAX_CHARS = 900
OVERLAP = 120
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")


def chunk_markdown(text: str) -> List[Tuple[str, str]]:
    """Return (heading, chunk_text) pairs. Sections are split at paragraphs; long paragraphs are cut with overlap."""
    sections: List[Tuple[str, List[str]]] = [("", [])]
    in_code = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
        m = None if in_code else _HEADING.match(line)
        if m:
            sections.append((m.group(2).strip(), []))
        else:
            sections[-1][1].append(line)

    chunks: List[Tuple[str, str]] = []
    for heading, lines in sections:
        paragraphs = [p.strip() for p in "\n".join(lines).split("\n\n") if p.strip()]
        current = ""
        for para in paragraphs:
            while len(para) > MAX_CHARS:
                if current:
                    chunks.append((heading, current))
                    current = ""
                chunks.append((heading, para[:MAX_CHARS]))
                para = para[MAX_CHARS - OVERLAP:]
            if current and len(current) + len(para) + 2 > MAX_CHARS:
                chunks.append((heading, current))
                current = para
            else:
                current = (current + "\n\n" + para) if current else para
        if current:
            chunks.append((heading, current))
    return chunks
