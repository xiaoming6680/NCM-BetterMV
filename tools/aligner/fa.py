# Lyric forced alignment for BetterMV's optional aligner pack: numpy + onnxruntime only.
#
# NetEase gives most songs line-timed lyrics only; the plugin then spreads each line's words over the line by syllable
# count. This finds when each word is actually sung: MMS-FA (Meta's multilingual CTC aligner, 1 130 languages through
# romanised text) gives per-frame letter probabilities for the vocal track, and a CTC Viterbi fits the line's letters
# to them, each line held near its line timestamp so a repeated line can't slide onto the repeat next to it.
# Measured in docs/ALIGNER.md.
import re
import unicodedata
import numpy as np

LABELS = ['-', 'a', 'i', 'e', 'n', 'o', 'u', 't', 's', 'r', 'm', 'k', 'l', 'd', 'g', 'h', 'y', 'b', 'p', 'w', 'c',
          'v', 'j', 'z', 'f', "'", 'q', 'x', '*']
IDX = {c: i for i, c in enumerate(LABELS)}
BLANK, STAR = 0, IDX['*']
RATE, HOP = 16000, 320
FPS = RATE / HOP

HAN = re.compile(r'[㐀-鿿豈-﫿]')
HANGUL = re.compile(r'[가-힣]')

# Kana → romaji (Hepburn-ish; small kana and the long-vowel mark lengthen nothing, which is fine for alignment).
_KANA = dict(zip(
    'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゃゅょっゔ',
    'a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo '
    'ra ri ru re ro wa o n ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po a i u e o ya yu yo '
    '_ vu'.split()))

def _kana(ch):
    o = ord(ch)
    if 0x30a1 <= o <= 0x30f6: ch = chr(o - 0x60)  # katakana → hiragana
    r = _KANA.get(ch)
    return '' if r in (None, '_') else r

# Hangul syllable → revised romanisation (initial, vowel, final).
_L = 'g kk n d tt r m b pp s ss _ j jj ch k t p h'.split()
_V = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split()
_T = '_ k k k n n n t l k m l l l p l m p p t t ng t t k t p t'.split()

def _hangul(ch):
    o = ord(ch) - 0xac00
    l, v, t = o // 588, (o % 588) // 28, o % 28
    return _L[l].replace('_', '') + _V[v] + (_T[t].replace('_', '') if t else '')

_pinyin = None
# Folds Latin extensions and common alphabets to the acoustic model's 26 letters.
_FOLD = str.maketrans({
    'æ':'ae', 'œ':'oe', 'ø':'o', 'ß':'ss', 'ł':'l', 'đ':'d', 'ð':'d', 'þ':'th', 'ı':'i', '’':"'",
    **dict(zip('абвгдежзиклмнопрстуфхцчшщъыьэюяєіїґ', 'a b v g d e zh z i k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya ye i yi g'.split(), strict=True)),
    **dict(zip('αβγδεζηθικλμνξοπρσςτυφχψω', 'a v g d e z i th i k l m n x o p r s s t i f ch ps o'.split(), strict=True)),
    **dict(zip('ابتثجحخدذرزسشصضطظعغفقكلمنهويىةپچژگکی', 'a b t th j h kh d dh r z s sh s d t z a gh f q k l m n h w y a h p ch zh g k y'.split(), strict=True)),
})


def _han(text):
    global _pinyin
    if _pinyin is None:
        from pypinyin import lazy_pinyin
        _pinyin = lazy_pinyin
    return _pinyin(text, errors=lambda part: list(part))


def _latin(text):
    # Kana and hangul have to be read before decomposing combining marks.
    out = []
    for ch in unicodedata.normalize('NFKC', text).lower():
        if '぀' <= ch <= 'ヿ': out.append(_kana(ch))
        elif HANGUL.match(ch): out.append(_hangul(ch))
        elif ch in 'ёйї': out.append({'ё':'yo', 'й':'y', 'ї':'yi'}[ch])
        else: out.append(ch)
    folded = unicodedata.normalize('NFD', ''.join(out)).translate(_FOLD)
    return ''.join(c for c in folded if c in IDX and c not in '*-')


def romanize(word):
    return [IDX[c] for c in _latin(''.join(_han(word)) if HAN.search(word) else word)]


def _japanese(words, reading):
    """Split service romaji on matching kana and mora boundaries. With no
    reliable reading, leave kanji for interpolation rather than forcing pinyin."""
    sounds = ['' if HAN.search(w) else _latin(w) for w in words]
    parts = [_latin(p).replace("'", '') for p in reading.split()]
    roman = ''.join(parts)
    if not roman or len(roman) > 512 or len(words) > 180: return sounds
    boundaries, end = set(), 0
    for p in parts:
        end += len(p)
        boundaries.add(end)
    # Short kana like "o" can also occur inside the previous kanji's reading.
    # Keep ambiguous cuts until the rest of the sequence has matched.
    costs, steps = {0: 0.}, []
    for i, (word, sound) in enumerate(zip(words, sounds)):
        options = [sound.replace("'", '')]
        if word in ('は', 'へ', 'を'): options.append({'は':'wa', 'へ':'e', 'を':'wo'}[word])
        if word in 'ゃゅょャュョ': options.append(sound[-1:])
        if i+1 < len(words) and words[i+1] in 'ゃゅょャュョ' and sound.endswith('i'): options.append(sound[:-1])
        if word in 'っッ' and i+1 < len(words): options.append(sounds[i+1][:1])
        kanji = bool(HAN.search(word))
        next_costs, prev = {}, {}
        for pos, cost in costs.items():
            if kanji:
                ends = range(pos+1, min(pos+10, len(roman))+1)
            else:
                ends = [pos+len(s) for s in options if roman.startswith(s, pos)]
            for j in ends:
                if kanji and roman[j-1] not in 'aeioun': continue
                score = cost + (.1*(j-pos-3.5)**2 if kanji else 0) + (0 if j in boundaries else .4)
                if score < next_costs.get(j, float('inf')):
                    next_costs[j], prev[j] = score, pos
        if not next_costs: return sounds
        costs = next_costs
        steps.append(prev)
    pos = len(roman)
    if pos not in costs: return sounds
    for i in reversed(range(len(words))):
        prev = steps[i][pos]
        sounds[i] = roman[prev:pos]
        pos = prev
    return sounds


def _pronunciations(line):
    words = line['words']
    if line.get('reading') or re.search('[ぁ-ヺ]', ''.join(words)):
        sounds = _japanese(words, line.get('reading', ''))
    else:
        # Keep phrase context for polyphonic Han characters, without changing word ownership.
        text = ''.join(words)
        pieces = _han(text) if HAN.search(text) else None
        if pieces and len(pieces) == len(text):
            sounds, at = [], 0
            for word in words:
                sounds.append(_latin(''.join(pieces[at:at+len(word)])))
                at += len(word)
        else:
            sounds = [_latin(w) for w in words]
    return [[] if aside else [IDX[c] for c in s] for s, aside in zip(sounds, asides(words))]

def syllables(word):
    """Rough syllable count, as the plugin counts them (src/lyrics/parse.ts): a CJK character is one."""
    if re.search(r'[぀-ヿ㐀-鿿豈-﫿가-힯]', word): return len(re.findall(r'[぀-ヿ㐀-鿿豈-﫿가-힯]', word))
    vowels = re.findall('[аеёиоуыэюяіїєαεηιουωάέήίόύώ]', word.lower())
    if vowels: return len(vowels)
    groups = re.findall(r'[aeiouy]+', re.sub(r'e$', '', _latin(word)))
    return max(1, len(groups))

OPEN, CLOSE = '(（[【', ')）]】'

def asides(words):
    """Words inside brackets: backing vocals sung over the lead. They are left out of the alignment (forced alignment
    assumes one voice singing one word after another)."""
    out, depth = [], 0
    for w in words:
        if w[:1] in OPEN: depth += 1
        out.append(depth > 0)
        if w[-1:] in CLOSE: depth = max(0, depth - 1)
    return out

def resample(x, src, dst=RATE):
    """Band-limited resampling by FFT, in overlapping blocks (memory stays small for long songs)."""
    if src == dst: return x.astype(np.float32)
    block, pad = src * 30, src
    out = []
    for s in range(0, len(x), block):
        a, b = max(0, s - pad), min(len(x), s + block + pad)
        seg = x[a:b].astype(np.float64)
        n_out = int(round(len(seg) * dst / src))
        spec = np.fft.rfft(seg)
        keep = n_out // 2 + 1
        spec = spec[:keep] if keep <= len(spec) else np.pad(spec, (0, keep - len(spec)))
        y = np.fft.irfft(spec, n_out) * (n_out / len(seg))
        y0 = int(round((s - a) * dst / src))
        y1 = y0 + int(round((min(len(x), s + block) - s) * dst / src))
        out.append(y[y0:y1])
    return np.concatenate(out).astype(np.float32) if out else np.zeros(0, np.float32)

def emissions(sess, audio, chunk=30.0, ctx=1.0, progress=None):
    """Letter log-probabilities [frames, 29] for a 16 kHz track (the star column is 0: it may stand for anything),
    run in overlapping chunks."""
    n = len(audio)
    T = max(0, (n - 400) // HOP + 1)
    out = np.full((T, len(LABELS)), -30.0, np.float32)
    out[:, STAR] = 0.0
    step, c = int(chunk * RATE), int(ctx * RATE)
    starts = list(range(0, n, step))
    for k, s in enumerate(starts):
        a, b = max(0, s - c), min(n, s + step + c)
        x = audio[a:b]
        if len(x) < 4000: continue
        x = (x - x.mean()) / np.sqrt(x.var() + 1e-5)
        lg = sess.run(None, {'audio': x[None].astype(np.float32)})[0][0]
        lg = lg - lg.max(-1, keepdims=True)
        lg = lg - np.log(np.exp(lg).sum(-1, keepdims=True))
        f0 = a // HOP
        f_lo, f_hi = s // HOP, min(T, (s + step) // HOP)
        k0, k1 = f_lo - f0, min(len(lg), f_hi - f0)
        if k1 > k0: out[f_lo:f_lo + (k1 - k0), :-1] = lg[k0:k1]
        if progress: progress((k + 1) / len(starts))
    return out

def viterbi(lp, targets, lo, hi):
    """CTC forced alignment of `targets` on log-probs lp [T, C]; target k may only be emitted in frames lo[k]..hi[k].
    Returns (first frame, last frame, mean log-prob) per target, or None when no path fits the bounds."""
    T, L = len(lp), len(targets)
    S = 2 * L + 1
    lab = np.zeros(S, np.int64); lab[1::2] = targets
    tok = np.zeros(S, bool); tok[1::2] = True
    lo_s = np.zeros(S, np.int64); hi_s = np.full(S, T - 1, np.int64)
    lo_s[1::2] = lo; hi_s[1::2] = hi
    skip = np.zeros(S, bool)
    if L > 1: skip[3::2] = np.asarray(targets[1:]) != np.asarray(targets[:-1])
    NEG = np.float32(-1e9)
    dp = np.full(S, NEG, np.float32)
    dp[0] = lp[0, BLANK]
    if lo_s[1] <= 0 <= hi_s[1]: dp[1] = lp[0, lab[1]]
    back = np.zeros((T, S), np.int8)
    neg1, neg2 = np.array([NEG], np.float32), np.array([NEG, NEG], np.float32)
    for t in range(1, T):
        adv = np.concatenate([neg1, dp[:-1]])
        sk = np.where(skip, np.concatenate([neg2, dp[:-2]]), NEG)
        best = np.maximum(dp, np.maximum(adv, sk))
        back[t] = np.where(best == dp, 0, np.where(best == adv, 1, 2))
        allowed = ~tok | ((lo_s <= t) & (t <= hi_s))
        dp = np.where(allowed, best + lp[t, lab], NEG).astype(np.float32)
    end = S - 1 if dp[S - 1] >= dp[S - 2] else S - 2
    if dp[end] <= NEG / 2: return None
    first = np.full(L, -1, np.int64); last = np.full(L, -1, np.int64)
    score = np.zeros(L); frames = np.zeros(L)
    s = end
    for t in range(T - 1, -1, -1):
        if s % 2:
            k = s // 2
            first[k] = t
            if last[k] < 0: last[k] = t
            score[k] += lp[t, lab[s]]; frames[k] += 1
        s -= int(back[t, s])
    return first, last, score / np.maximum(frames, 1)

def _recover(lines, narrow, wide):
    """A run of different phrases must fit the audio better in the same direction.
    A wider window alone also finds repeated hooks, background vocals and noise."""
    proposal, on_cue = {}, {}
    for i, (line, old, new) in enumerate(zip(lines, narrow, wide)):
        placed = [w for w in new['words'] if w]
        if not placed or not new['words'][0] or sum(map(len, line['phones'])) < 3: continue
        start = float(placed[0][0])
        delta = start - line['start']
        neighbour = i-1 if delta < 0 else i+1
        if not 0 <= neighbour < len(lines): neighbour = i
        gap = abs(lines[neighbour]['start'] - line['start'])
        if abs(delta) < .75 or abs(delta) > min(12., max(3., gap + 1.25)): continue
        if any(b[0] - a[1] > 3 for a, b in zip(placed, placed[1:])): continue
        if placed[-1][1] - start > line['budget'] + .5: continue
        quality = new['conf'] or 0
        gain = quality - (old['conf'] or 0)
        if abs(start - lines[neighbour]['start']) < .65 and quality >= .035 and gain > -.03:
            on_cue[i] = (start, delta, gain)
        if abs(delta) < 1.05: continue
        # Refrains close to another copy are ambiguous, even if that copy
        # is louder. Require especially clear evidence to move such a line.
        repeated = any(lines[j]['phones'] == line['phones'] and abs(lines[j]['start'] - line['start']) < 24
                       for j in range(max(0, i-10), min(len(lines), i+11)) if j != i)
        if quality < (.32 if repeated else .15) or gain < .055: continue
        proposal[i] = (start, delta, gain)

    accepted = set()
    for i, (_, delta, gain) in proposal.items():
        for j in (i-1, i+1):
            if j not in proposal or lines[i]['phones'] == lines[j]['phones']: continue
            if abs(lines[i]['start'] - lines[j]['start']) > 14: continue
            _, other, improvement = proposal[j]
            if delta * other > 0 and gain + improvement >= .20:
                accepted.add(i)
                break

    # Three distinct consecutive matches on the adjacent cue also support
    # softer words in the same verse. Never accept a loop of the same text.
    for i in on_cue:
        for length in (3, 4, 5):
            ids = range(i, i+length)
            if not all(j in on_cue and on_cue[j][1]*on_cue[i][1] > 0 for j in ids): break
            if sum(on_cue[j][2] for j in ids) < .065 * length: continue
            if len({tuple(map(tuple, lines[j]['phones'])) for j in ids}) < 3: continue
            for j in ids:
                proposal[j] = on_cue[j]
                accepted.add(j)

    # Do not splice a corrected run over an uncorrected neighbour. Check both
    # ends again after rejecting a boundary, including across decoding groups.
    starts = [next((float(w[0]) for w in r['words'] if w), l['start']) for l, r in zip(lines, narrow)]
    while accepted:
        discard = set()
        for i in accepted:
            a = proposal[i][0]
            if i and a <= (proposal[i-1][0] if i-1 in accepted else starts[i-1]): discard.add(i)
            if i+1 < len(lines) and a >= (proposal[i+1][0] if i+1 in accepted else starts[i+1]): discard.add(i)
            if i-1 not in accepted and i+1 not in accepted: discard.add(i)
        if not discard: break
        accepted -= discard
    for i in accepted:
        narrow[i] = dict(wide[i], anchor=proposal[i][0])
    return narrow


def align(lp, lines, pre=.8, late=1.5, post=.5, max_group=15.0, base=2., per_syllable=.8, lead=.04):
    """Decode once close to the source and once with neighbouring phrases in play.
    The two paths reuse one acoustic inference. Only corroborated runs may move."""
    prepared = []
    for l in lines:
        budget = base + per_syllable * sum(syllables(w) for w in l['words'])
        prepared.append(dict(l, phones=_pronunciations(l), budget=budget,
                             next=min(l['next'], l['start'] + budget)))
    # A wildcard may cover backing music, but swallowing distinct vocal onsets
    # should cost a little more than sitting in silence.
    local = lp.copy()
    local[:, STAR] = .2 * np.clip(lp[:, BLANK], -8, 0)
    near = _fit(local, prepared, pre, late, post, max_group, lead)
    if len(lines) < 2: return near
    wide = _fit(lp, prepared, 12., 12., 12., 55., lead, wide=True)
    return _recover(prepared, near, wide)


def _fit(lp, lines, pre, late, post, max_group, lead, wide=False):
    dur = len(lp) / FPS
    result = [{'words': [None] * len(l['words']), 'conf': None} for l in lines]
    groups, cur = [], []
    for i, l in enumerate(lines):
        if cur and (l['start'] - lines[cur[0]]['start'] > max_group or l['start'] - lines[cur[-1]]['next'] > (pre if wide else .5)):
            groups.append(cur); cur = []
        cur.append(i)
    if cur: groups.append(cur)
    for g in groups:
        # Include one neighbour on either side of a wide group to stop the
        # first/last word borrowing a similar sound from the preceding verse.
        begin, end = g[0], g[-1]
        if wide:
            if begin and lines[begin]['start'] - lines[begin-1]['next'] <= pre: g = [begin-1] + g
            if end+1 < len(lines) and lines[end+1]['start'] - lines[end]['next'] <= pre: g = g + [end+1]
        w0 = max(0.0, lines[g[0]]['start'] - pre)
        w1 = min(dur, max(lines[i]['next'] for i in g) + post)
        f0, f1 = int(w0 * FPS), int(w1 * FPS)
        if f1 - f0 < 10: continue
        span = f1 - f0 - 1
        targets, lo, hi, owner = [STAR], [0], [span], [None]
        for i in g:
            l = lines[i]
            a = max(0, int((l['start'] - pre) * FPS) - f0)
            b = min(span, int((l['next'] + post) * FPS) - f0)
            if wide:
                # Search at most one neighbouring cue in either direction.
                prev = lines[i-1]['start'] if i else l['start']
                after = lines[i+1]['start'] if i+1 < len(lines) else l['start']
                a = max(a, int(min(l['start'] - 3., prev - 1.25) * FPS) - f0)
                # Time constraints refer to the corrected onset, not the later CTC peak.
                latest = min(l['start'] + late, max(l['start'] + 3., after + 1.25))
                first_hi = min(b, round((latest + lead) * FPS) - f0)
            else:
                first_hi = min(b, int((l['start'] + late) * FPS) - f0)
            started = False
            for j, letters in enumerate(l['phones']):
                if not letters: continue
                for k, c in enumerate(letters):
                    targets.append(c); lo.append(a); hi.append(b if started else first_hi)
                    owner.append((i, j, k == 0, k == len(letters) - 1))
                    started = True
                targets.append(STAR); lo.append(0); hi.append(span); owner.append(None)
        if len(targets) <= 1: continue
        fit = viterbi(lp[f0:f1], targets, np.array(lo), np.array(hi))
        if fit is None: continue
        first, last, score = fit
        probs = {}
        for k, o in enumerate(owner):
            if o is None: continue
            i, j, is_first, is_last = o
            if i < begin or i > end: continue
            probs.setdefault(i, []).append(float(np.exp(score[k])))
            cell = result[i]['words'][j] or [None, None]
            if is_first: cell[0] = round(max(0.0, (f0 + first[k]) / FPS - lead), 3)
            if is_last: cell[1] = round((f0 + last[k] + 1) / FPS, 3)
            result[i]['words'][j] = cell
        for i, p in probs.items(): result[i]['conf'] = round(float(np.mean(p)), 4)
    return result
