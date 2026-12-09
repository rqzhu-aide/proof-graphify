"""Offline display of explicit LaTeX math; canonical text is never rewritten.

Derived from proof-graphify scripts/overview_math.py (MIT). This is a presentation
adapter, not a TeX interpreter. Unsupported expressions remain inspectable as
labeled literal text. The shared latex2mathml package is
optional at import time, so an unavailable converter cannot hide evidence.
"""
from __future__ import annotations

import html
import re
import unicodedata
from functools import lru_cache
from xml.etree import ElementTree as ET


MATHML_NS = "http://www.w3.org/1998/Math/MathML"
_ENVIRONMENTS = frozenset((
    "cases matrix matrix* pmatrix pmatrix* bmatrix bmatrix* Bmatrix Bmatrix* "
    "vmatrix vmatrix* Vmatrix Vmatrix* smallmatrix array split align align* "
    "substack displaylines eqalign eqalignno"
).split())
CONFIGURATION = {
    "adapter_version": 16,
    "delimiters": [["$", "$"], ["$$", "$$"], [r"\(", r"\)"], [r"\[", r"\]"]],
    "output": "static native MathML with original LaTeX annotation",
    "maximum_formula_characters": 8192,
    "macro_expansion": False,
    "supported_environments": sorted(_ENVIRONMENTS),
}
_TAGS = frozenset((
    "math mrow mi mn mo mtext mspace ms mfrac msqrt mroot mstyle "
    "mpadded mphantom mfenced menclose msub msup msubsup munder mover "
    "munderover mmultiscripts mprescripts none mtable mtr mtd mlabeledtr"
).split())
_ATTRIBUTES = frozenset((
    "display displaystyle scriptlevel mathvariant stretchy fence separator form linebreak "
    "lspace rspace minsize maxsize movablelimits accent accentunder linethickness "
    "bevelled numalign denomalign rowalign columnalign groupalign align rowspacing "
    "columnspacing columnwidth width height depth voffset notation open close "
    "separators equalrows equalcolumns columnlines rowlines frame framespacing "
    "side minlabelspacing rowspan columnspan"
).split())
_DECODED_ESCAPE = re.compile(
    r"\t(?:heta|au|imes|ilde|riangle|frac|o(?!\s*\())(?![A-Za-z])"
    r"|\n(?:abla|otin)(?![A-Za-z])"
    r"|\r(?:Vert|vert|ho|ight(?:arrow)?|angle|floor|ceil|brace)(?![A-Za-z])"
    r"|\x08eta(?![A-Za-z])")
_CONTROL_NAMES = {"\t": "tab", "\n": "newline", "\r": "carriage return", "\b": "backspace"}
_CONTROL_LETTERS = {"\t": "t", "\n": "n", "\r": "r", "\b": "b"}


_ALPHABET_NAMES = {
    "bold": "BOLD", "italic": "ITALIC", "bold-italic": "BOLD ITALIC",
    "script": "SCRIPT", "bold-script": "BOLD SCRIPT",
    "fraktur": "FRAKTUR", "bold-fraktur": "BOLD FRAKTUR",
    "double-struck": "DOUBLE-STRUCK", "sans-serif": "SANS-SERIF",
    "bold-sans-serif": "SANS-SERIF BOLD", "sans-serif-italic": "SANS-SERIF ITALIC",
    "sans-serif-bold-italic": "SANS-SERIF BOLD ITALIC", "monospace": "MONOSPACE",
}


@lru_cache(maxsize=1)
def _alphabet_maps() -> dict[str, dict[str, str]]:
    """Use assigned Unicode font decompositions, including legacy letter forms."""
    maps = {variant: {} for variant in _ALPHABET_NAMES}
    names = sorted(_ALPHABET_NAMES.items(), key=lambda pair: len(pair[1]), reverse=True)
    for codepoint in range(0x1D400, 0x1D800):
        character = chr(codepoint)
        decomposition = unicodedata.decomposition(character).split()
        if len(decomposition) != 2 or decomposition[0] != "<font>":
            continue
        name = unicodedata.name(character, "")
        for variant, alphabet in names:
            if name.startswith("MATHEMATICAL " + alphabet + " "):
                maps[variant][chr(int(decomposition[1], 16))] = character
                break
    # Unicode left holes in the mathematical alphabet block for existing
    # script, fraktur, and double-struck letters in Letterlike Symbols.
    for codepoint in range(0x2100, 0x2150):
        character = chr(codepoint)
        decomposition = unicodedata.decomposition(character).split()
        if len(decomposition) != 2 or decomposition[0] != "<font>":
            continue
        name = unicodedata.name(character, "")
        for variant, prefix in (("script", "SCRIPT "), ("fraktur", "BLACK-LETTER "),
                                ("double-struck", "DOUBLE-STRUCK ")):
            if name.startswith(prefix) and not name.startswith(prefix + "ITALIC "):
                maps[variant].setdefault(chr(int(decomposition[1], 16)), character)
                break
    # The legacy italic h is named PLANCK CONSTANT rather than ITALIC SMALL H.
    maps["italic"]["h"] = "ℎ"
    return maps


@lru_cache(maxsize=512)
def _alphabet_mathml(markup: str) -> str:
    """Materialize mathematical alphabets that MathML Core does not style.

    Only identifier and number tokens are transformed. Prose, operators and
    the original LaTeX annotation are never treated as alphabet characters.
    A token without an assigned representation raises instead of losing its
    scientific distinction in the browser.
    """
    if 'mathvariant="' not in markup:
        return markup
    root = ET.fromstring(markup)
    changed = False

    def visit(element, inherited=None):
        nonlocal changed
        tag = element.tag.rsplit("}", 1)[-1]
        if tag in {"annotation", "annotation-xml"}:
            return
        variant = element.get("mathvariant", inherited)
        if tag in {"mi", "mn"} and variant and variant != "normal":
            alphabet = _alphabet_maps().get(variant)
            if alphabet is None or len(element):
                raise ValueError("unsupported mathematical alphabet: " + variant)
            converted = []
            for character in element.text or "":
                if character in alphabet:
                    converted.append(alphabet[character])
                elif tag == "mn" and (character.isspace() or character in ".,"):
                    converted.append(character)
                else:
                    raise ValueError("no Unicode " + variant + " form for " + repr(character))
            element.text = "".join(converted)
            element.set("mathvariant", "normal")
            changed = True
        for child in element:
            visit(child, variant)

    visit(root)
    if not changed:
        return markup
    # The core renderer emits unprefixed MathML. Keep that shape while
    # preserving the original annotation and accessibility label verbatim.
    for element in root.iter():
        element.tag = element.tag.rsplit("}", 1)[-1]
    root.set("xmlns", "http://www.w3.org/1998/Math/MathML")
    return ET.tostring(root, encoding="unicode", short_empty_elements=False)


def _escaped(text: str, index: int) -> bool:
    start = index
    while start > 0 and text[start - 1] == "\\":
        start -= 1
    return (index - start) % 2 == 1


def _spans(text: str):
    """Yield explicit math spans; a final unmatched opener retains its full tail."""
    index = 0
    while index < len(text):
        if _escaped(text, index):
            index += 1
            continue
        doubled = False
        if text.startswith(r"\\(", index) or text.startswith(r"\\[", index):
            opening = text[index:index + 3]
            closing = r"\\)" if opening.endswith("(") else r"\\]"
            display = "inline" if opening.endswith("(") else "block"
            doubled = True
        elif text.startswith("$$", index):
            opening, closing, display = "$$", "$$", "block"
        elif text[index] == "$":
            opening, closing, display = "$", "$", "inline"
        elif text.startswith(r"\(", index):
            opening, closing, display = r"\(", r"\)", "inline"
        elif text.startswith(r"\[", index):
            opening, closing, display = r"\[", r"\]", "block"
        else:
            index += 1
            continue
        end = index + len(opening)
        while end < len(text):
            if text.startswith(closing, end) and not _escaped(text, end):
                if closing != "$" or not (text.startswith("$$", end) or text[end - 1] == "$"):
                    break
            end += 1
        if end == len(text):
            # An isolated doubled slash is ordinary prose, often a path. Only
            # a paired math-like delimiter is evidence of accidental escaping.
            if doubled:
                index += len(opening)
                continue
            yield index, len(text), None, display
            return
        finish = end + len(closing)
        yield index, finish, text[index + len(opening):end], display
        index = finish


def _outer_aligned(tex: str, display: str) -> str:
    """Adapt only an unmodified standalone display wrapper for the converter."""
    match = re.fullmatch(r"\s*\\begin\s*\{aligned\}(.*?)\\end\s*\{aligned\}\s*", tex, re.S)
    if display != "block" or match is None or _escaped(tex, match.end(1)):
        return tex
    body = match[1]
    if body.lstrip().startswith("[") or any(c == "%" and not _escaped(body, i) for i, c in enumerate(body)):
        return tex
    if re.search(r"\\(?:begin|end|tag|label|notag|nonumber|cr|hline|hdashline|intertext|shortintertext|noalign|omit|span|multicolumn)(?![A-Za-z])", body):
        return tex
    # Three slashes can join a row break directly to a control word.
    # Inspect maximal runs so longer runs and control symbols stay excluded.
    for run in re.finditer(r"\\{3,}", body):
        if len(run[0]) != 3 or not re.match(r"[A-Za-z]", body[run.end():]):
            return tex
    if re.search(r"(?<!\\)\\\\\s*[\[*]", body):
        return tex
    return (tex[:match.start(1)].replace("{aligned}", "{align*}") + body
            + tex[match.end(1):].replace("{aligned}", "{align*}"))


def _split_terminal_tag(tex: str, display: str) -> tuple[str, str | None]:
    """Split one simple display tag; leave other forms for _check_tex to reject."""
    matches = [match for match in re.finditer(r"\\tag(?![A-Za-z])", tex)
               if not _escaped(tex, match.start())]
    if display != "block" or len(matches) != 1:
        return tex, None
    position = matches[0].start()
    suffix = re.fullmatch(r"\\tag\s*\{([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)\}\s*", tex[position:])
    body = tex[:position]
    if suffix is None or not body.strip():
        return tex, None
    depth = 0
    for index, character in enumerate(body):
        if _escaped(body, index):
            continue
        if character == "%":
            return tex, None
        if character in "{}":
            depth += 1 if character == "{" else -1
            if depth < 0:
                return tex, None
    environments = []
    for match in re.finditer(r"\\(begin|end)\s*\{([^{}]*)\}", body):
        if _escaped(body, match.start()):
            continue
        if match[1] == "begin":
            environments.append(match[2])
        elif not environments or environments.pop() != match[2]:
            return tex, None
    if depth or environments:
        return tex, None
    return body, suffix[1]


def _check_tex(tex: str) -> None:
    """Reject structures the converter can otherwise silently discard or expand."""
    for match in re.finditer(r"\\tag(?![A-Za-z])", tex):
        if not _escaped(tex, match.start()):
            raise ValueError("explicit equation tags are not displayed")
    # JSON accepts \t, \n and \r, so an under-escaped \rVert becomes a carriage
    # return followed by Vert (likewise \theta, \rho, \nabla). The converter then
    # renders the remaining letters as mathematics without an error. Only flag
    # these distinctive remnants: ordinary whitespace and ambiguous newline/tab +
    # words (such as eq, ext, u) are not evidence of a lost command. A CRLF does
    # not match, nor does a longer identifier or little-o notation.
    damaged = _DECODED_ESCAPE.search(tex)
    if damaged:
        control, remnant = damaged[0][0], damaged[0][1:]
        raise ValueError("likely decoded LaTeX escape: " + _CONTROL_NAMES[control] + " + " + remnant
                         + "; check JSON escaping for \\" + _CONTROL_LETTERS[control] + remnant)
    depth = 0
    for index, character in enumerate(tex):
        if character in "{}" and not _escaped(tex, index):
            depth += 1 if character == "{" else -1
            if depth < 0:
                raise ValueError("unmatched brace")
    if depth:
        raise ValueError("unmatched brace")
    for match in re.finditer(r"\\(?:begin|end)\s*\{([^{}]*)\}", tex):
        if not _escaped(tex, match.start()) and match[1] not in _ENVIRONMENTS:
            raise ValueError("unsupported environment")
    for match in re.finditer(r"\\(?:newcommand|renewcommand|providecommand|def|gdef|edef|xdef|let|DeclareMathOperator|newenvironment|renewenvironment)\b", tex):
        if not _escaped(tex, match.start()):
            raise ValueError("source macro definitions are not expanded")
    # A doubled command slash is accepted by the converter as a line break,
    # then letters (e.g. 'mathbf'), which can silently change the display.
    # Inside a row environment, however, those letters can legitimately begin
    # the next row. Do not infer corruption there.
    environments = []
    for match in re.finditer(
            r"\\(begin|end)\s*\{([^{}]*)\}|(?<!\\)\\\\([A-Za-z]{2,})", tex):
        if _escaped(tex, match.start()):
            continue
        if match[1] == "begin":
            environments.append(match[2])
        elif match[1] == "end":
            if environments and environments[-1] == match[2]:
                environments.pop()
        elif not environments:
            # These braced row commands also permit \\\\ without an environment.
            # Their body is parsed by the converter; avoid guessing whether a
            # following bare word was intended as a command.
            if _in_row_argument(tex, match.start()):
                continue
            raise ValueError("likely doubled LaTeX command slash: " + match.group(0)
                             + "; check the stored text's escaping")


def _in_row_argument(tex: str, position: int) -> bool:
    for match in re.finditer(r"\\(?:substack|displaylines|eqalign|eqalignno)\s*\{", tex):
        if match.end() > position or _escaped(tex, match.start()):
            continue
        depth = 1
        for index in range(match.end(), position):
            if tex[index] in "{}" and not _escaped(tex, index):
                depth += 1 if tex[index] == "{" else -1
            if depth == 0:
                break
        if depth:
            return True
    return False


def _ordinary_spacing(elements) -> None:
    """Use ordinary spacing for bounded kerning shapes, retaining symbols."""
    def tagged(element, name):
        return element.tag in (name, "{" + MATHML_NS + "}" + name)

    def thin(element):
        return (tagged(element, "mspace") and element.attrib == {"width": "negativethinmathspace"}
                and not len(element) and not element.text and not element.tail)

    def operator(element, text):
        return (tagged(element, "mo") and not len(element)
                and element.text == text and not element.tail)

    def operand(element):
        return ((tagged(element, "mi") or tagged(element, "mn"))
                and not len(element) and bool((element.text or "").strip()) and not element.tail)

    def scripted(element, base):
        arity = next((size for name, size in (("msub", 2), ("msup", 2), ("msubsup", 3))
                      if tagged(element, name)), None)
        return (arity is not None and len(element) == arity
                and not element.text and not element.tail and base(element[0]))

    def integral(element):
        return operator(element, "∫") or scripted(element, lambda base: operator(base, "∫"))

    def bracket_edge(element, first):
        # Inspect one ordinary row boundary without flattening or searching it.
        if tagged(element, "mrow") and len(element) and not element.text and not element.tail:
            return element[0 if first else -1]
        return element

    for parent in elements:
        if tagged(parent, "msup") and len(parent) == 2:
            exponent = parent[1]
            if (tagged(exponent, "mrow") and not exponent.text and not exponent.tail
                    and len(exponent) == 2 and thin(exponent[0]) and operator(exponent[1], "⊤")):
                exponent.remove(exponent[0])
        if not (tagged(parent, "mrow") or tagged(parent, "mtd")):
            continue
        siblings = list(parent)
        for index in range(len(siblings) - 4):
            left, before, dot, after, right = siblings[index:index + 5]
            if ((operand(left) or (operator(left, ")") and left.attrib == {"stretchy": "false"}))
                    and thin(before) and operator(dot, "·") and not dot.attrib
                    and thin(after) and operand(right)):
                parent.remove(before)
                parent.remove(after)
        for index, space in enumerate(siblings[:-1]):
            fence = siblings[index + 1]
            if tagged(fence, "mrow") and len(fence):
                fence = fence[0]
            previous = siblings[index - 1] if index else None
            if (thin(space) and tagged(fence, "mo") and not len(fence)
                    and (
                        fence.text in ("[", "(", "{")
                        and fence.get("fence") == "true" and fence.get("form") == "prefix"
                        or fence.text in ("[", "(", "{", r"\{", r"\lbrace")
                        and set(fence.attrib) == {"minsize", "maxsize"}
                        and fence.get("minsize") == fence.get("maxsize")
                        and fence.get("minsize") in {"1.2em", "1.623em", "2.047em", "2.470em"}
                    )
                    and not (previous is not None and tagged(previous, "mspace")
                             and previous.get("width", "").strip().startswith(("negative", "-")))):
                parent.remove(space)
        for index in range(1, len(siblings) - 2):
            if (operator(siblings[index - 1], "∫") and thin(siblings[index])
                    and thin(siblings[index + 1]) and operator(siblings[index + 2], "∫")):
                parent.remove(siblings[index])
                parent.remove(siblings[index + 1])
        for index in range(1, len(siblings) - 1):
            previous, space, following = siblings[index - 1:index + 2]
            if not thin(space) or space not in parent:
                continue
            left, right = bracket_edge(previous, False), bracket_edge(following, True)
            brackets = ((operator(left, "[") and operator(right, "["))
                        or (operator(left, "]") and operator(right, "]")))
            norm_bars = (
                operator(previous, "‖") and operator(following, "|")
                or operator(previous, "|") and (
                    operator(following, "‖")
                    or scripted(following, lambda base: operator(base, "‖"))
                )
            )
            if (brackets or norm_bars
                    or (operator(previous, "∫") and operator(following, "∫"))
                    or ((operand(previous) or scripted(previous, operand)) and integral(following))):
                parent.remove(space)


def _safe_mathml(value: str, tex: str, display: str, equation_tag: str | None = None) -> str:
    if len(value) > 250_000 or re.search(r"<!\s*(?:DOCTYPE|ENTITY)", value, re.I):
        raise ValueError("unsupported converter output")
    root = ET.fromstring(value)
    if equation_tag is not None:
        ET.SubElement(root, "mspace", {"width": "1em"})
        ET.SubElement(root, "mtext").text = "(" + equation_tag + ")"
    elements = list(root.iter())
    if len(elements) > 10_000:
        raise ValueError("formula is too large")
    _ordinary_spacing(elements)
    for element in root.iter():
        tag = element.tag
        if tag.startswith("{" + MATHML_NS + "}"):
            tag = tag[len(MATHML_NS) + 2:]
        if tag not in _TAGS or any(name not in _ATTRIBUTES for name in element.attrib):
            raise ValueError("unsupported converter markup")
        # Native MathML Core uses CSS widths: legacy negative named spaces
        # are unsupported, and a negative numeric width cannot supply overlap.
        width = element.get("width", "").strip()
        if tag == "mspace" and width.startswith(("negative", "-")):
            raise ValueError("unsupported negative spacing in native MathML: " + width)
        # The converter treats a literal independence symbol as an identifier.
        # It is a relation, including when used as the base of a script.
        if tag == "mi" and element.text == "⫫" and not len(element):
            tag = "mo"
        # The converter emits \\sim as an ASCII tilde identifier. Only this
        # exact leaf is a relation; spaces, accents and text tildes stay intact.
        if tag == "mi" and element.text == "~" and not len(element):
            tag = "mo"
            element.text = "∼"
        # Sized delimiters can remain escaped in converter output. Repair only
        # exact operator leaves at one explicit size, retaining every attribute.
        if (tag == "mo" and not len(element) and element.get("minsize")
                and element.get("minsize") == element.get("maxsize")):
            element.text = {r"\{": "{", r"\}": "}", r"\lbrace": "{", r"\rbrace": "}",
                            r"\langle": "⟨", r"\rangle": "⟩", r"\|": "‖",
                            r"\lfloor": "⌊", r"\rfloor": "⌋"}.get(
                element.text, element.text)
        if tag == "mo" and element.text in {r"\{", r"\}", r"\lbrace", r"\rbrace"}:
            raise ValueError("an unconverted LaTeX brace remains literal: " + element.text)
        literal = re.search(r"\\[A-Za-z]+", (element.text or "") + (element.tail or ""))
        if literal:
            raise ValueError(f"an unsupported LaTeX command remains literal: {literal.group(0)}")
        arity = {"mfrac": 2, "mroot": 2, "msub": 2, "msup": 2,
                 "munder": 2, "mover": 2, "msubsup": 3, "munderover": 3}.get(tag)
        if arity is not None and len(element) != arity:
            raise ValueError("incomplete mathematical structure")
        element.tag = tag
    # Native MathML can leave a directly scripted fence unstretched despite its
    # explicit size. A one-child row supplies the same stretch context as the
    # opposite fence without changing the script's base or the original TeX.
    for element in elements:
        if element.tag in {"msub", "msup", "msubsup"}:
            base = element[0]
            if (base.tag == "mo" and base.text in {"|", "‖", "⟨", "⟩"}
                    and base.get("minsize")
                    and base.get("minsize") == base.get("maxsize")):
                element.remove(base)
                row = ET.Element("mrow")
                row.append(base)
                element.insert(0, row)
    if root.tag != "math":
        raise ValueError("converter did not return MathML")
    root.set("xmlns", MATHML_NS)
    root.set("display", display)
    root.set("aria-label", "LaTeX: " + tex)
    root.set("class", "math-display" if display == "block" else "math-inline")
    contents = list(root)
    root[:] = []
    semantics = ET.SubElement(root, "semantics")
    row = ET.SubElement(semantics, "mrow")
    row.extend(contents)
    ET.SubElement(semantics, "annotation", {"encoding": "application/x-tex"}).text = tex
    return ET.tostring(root, encoding="unicode", short_empty_elements=False)


def _group_scripted_binomials(tex: str) -> str:
    """Group only the converter input; keep the original TeX as evidence.

    latex2mathml 3.81.0 emits a binomial's two fences and fraction as three
    children of a script node. Explicit TeX grouping gives that node one base.
    Arguments may be braced or single unbraced tokens (\binom{n}{k} or
    \binom nk); anything else is left for the ordinary safety checks.
    """
    def skip_space(index: int) -> int:
        while index < len(tex) and tex[index].isspace():
            index += 1
        return index

    def argument_end(index: int) -> int | None:
        index = skip_space(index)
        if index == len(tex):
            return None
        if tex[index] == "{":
            depth = 1
            index += 1
            while index < len(tex) and depth:
                if tex[index] in "{}" and not _escaped(tex, index):
                    depth += 1 if tex[index] == "{" else -1
                index += 1
            return index if not depth else None
        if tex[index] == "\\":
            token = re.match(r"\\[A-Za-z]+|\\[^A-Za-z]", tex[index:])
            return index + token.end() if token else None
        return index + 1

    insertions = []
    for match in re.finditer(r"\\binom\b", tex):
        if _escaped(tex, match.start()):
            continue
        end = match.end()
        for _ in range(2):
            end = argument_end(end) if end is not None else None
            if end is None:
                break
        else:
            script = skip_space(end)
            if script < len(tex) and tex[script] in "^_":
                insertions.extend(((match.start(), "{"), (end, "}")))
    for index, brace in sorted(insertions, reverse=True):
        tex = tex[:index] + brace + tex[index:]
    return tex


_SIZED_BAR_RE = re.compile(
    r"(\\(?:Bigg[lmr]|bigg[lmr]|Big[lmr]|big[lmr]|Big|big)\s*)"
    r"\\(lVert|rVert|lvert|rvert|Vert|vert)(?![A-Za-z])")


def _sized_named_bars(tex: str) -> str:
    r"""Swap a sized named bar for the symbol form the converter supports.

    latex2mathml 3.81.0 leaves \lvert, \rvert, \vert, \lVert, \rVert, and
    \Vert literal when one directly follows a \big-family sizing command. The
    literal symbols | and ‖ convert at the same explicit size; \| would remain
    literal after a sizing command. \left\lVert already converts and is never touched.
    The lookahead is a letter class, not a word boundary: \rVert_{\mathcal H}
    has an underscore after the command name. Converter input only.
    """
    def replace(match: re.Match) -> str:
        if _escaped(tex, match.start()):
            return match.group(0)
        bar = "|" if match.group(2) in ("lvert", "rvert", "vert") else "‖"
        return match.group(1) + bar

    return _SIZED_BAR_RE.sub(replace, tex)


def _named_operators(tex: str) -> str:
    r"""Render exact \arg, \logit and \expit controls in converter input only."""
    return re.sub(r"\\(arg|logit|expit)(?![A-Za-z])", lambda match: (
        match.group(0) if _escaped(tex, match.start()) else
        r"\operatorname{" + match.group(1) + "}"
    ), tex)


def _independence_symbol(tex: str) -> str:
    r"""Display the common \perp\!\!\perp construction as U+2AEB.

    One to three negative thin spaces join the two perpendicular glyphs into
    the probability independence symbol. Adapt converter input only; the
    original TeX remains the annotation and canonical evidence. Other negative
    spacing falls back rather than silently losing the intended overlap.
    """
    return re.sub(r"\\perp(?:\s*\\!){1,3}\s*\\perp(?![A-Za-z])", lambda match: (
        match.group(0) if _escaped(tex, match.start()) else "⫫"
    ), tex)


@lru_cache(maxsize=512)
def _convert(tex: str, display: str) -> tuple[str | None, str]:
    if not tex.strip() or len(tex) > CONFIGURATION["maximum_formula_characters"]:
        return None, "The expression is empty or exceeds the display limit."
    damaged = _DECODED_ESCAPE.search(tex)
    if damaged:
        control, remnant = damaged[0][0], damaged[0][1:]
        return None, (f"Likely decoded LaTeX escape ({_CONTROL_NAMES[control]} + {remnant}); "
                      f"check JSON escaping for \\{_CONTROL_LETTERS[control]}{remnant}.")
    try:
        from latex2mathml.converter import convert
    except ImportError:
        return None, "The shared LaTeX converter is unavailable."
    try:
        body, equation_tag = _split_terminal_tag(tex, display)
        converter_tex = _outer_aligned(body, display)
        _check_tex(converter_tex)
        adapted = _independence_symbol(_named_operators(_sized_named_bars(_group_scripted_binomials(converter_tex))))
        # Suppress converter-invented numbers without rewriting source TeX.
        adapted = re.sub(r"\\(?:begin|end)\s*\{align\}", lambda match: (
            match.group(0) if _escaped(adapted, match.start()) else
            match.group(0).replace("{align}", "{align*}")
        ), adapted)
        return _safe_mathml(convert(adapted, display=display), tex, display, equation_tag), ""
    except Exception as exc:
        # Converter failures must never remove the original mathematical text.
        # The bounded reason locates the problem; a traceback would not.
        detail = str(exc).split("\n", 1)[0][:160]
        reason = "This LaTeX expression is unsupported by the offline converter."
        return None, f"{reason} {detail}" if detail else reason


def _fallback(literal: str, reason: str) -> str:
    return ('<span class="math-fallback" title="' + html.escape(reason, quote=True)
            + '"><span class="math-fallback-label">LaTeX (not rendered): </span><code>'
            + html.escape(literal, quote=True) + '</code></span>')


def render_text(text: str, diagnostics=None) -> str:
    """Escape prose and typeset only explicit math, without changing source text.

    When ``diagnostics`` is a list, each expression that falls back appends one
    entry with a bounded excerpt, the display mode, and the converter's reason,
    so callers can locate the failing record field without custom tooling.
    """
    text = str(text)
    parts, previous = [], 0
    for expression_index, (start, end, tex, display) in enumerate(_spans(text)):
        parts.append(html.escape(text[previous:start], quote=True))
        if text.startswith((r"\\(", r"\\["), start):
            markup, reason = None, ("Likely doubled LaTeX delimiter slashes; "
                                    "check the stored text's escaping.")
        elif tex is None:
            markup, reason = None, "The LaTeX opening delimiter has no matching closing delimiter."
        else:
            markup, reason = _convert(tex, display)
            if markup is not None:
                try:
                    markup = _alphabet_mathml(markup)
                except ValueError as exc:
                    markup = None
                    reason = ("This mathematical alphabet is unsupported by the offline display. "
                              + str(exc)[:160])
        if markup is None and diagnostics is not None:
            lowered = reason.lower()
            kind = ("unmatched_delimiter" if tex is None else
                    "converter_unavailable" if reason == "The shared LaTeX converter is unavailable." else
                    "damaged_escape" if "likely decoded latex escape" in lowered or "likely doubled" in lowered else
                    "unsupported_expression")
            diagnostics.append({"kind": kind, "classification": kind,
                                "excerpt": text[start:end][:200], "display": display,
                                "reason": reason, "expression_index": expression_index})
        parts.append(markup if markup is not None else _fallback(text[start:end], reason))
        previous = end
    parts.append(html.escape(text[previous:], quote=True))
    return "".join(parts)


def has_math(text: str) -> bool:
    """Whether text contains a recognized candidate, including diagnosed malformed math."""
    return next(_spans(str(text)), None) is not None
