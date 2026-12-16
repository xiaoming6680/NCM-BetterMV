"""Offline CTC fixtures. No model download or song lyrics required."""
import unittest
import numpy as np
import fa


def sounds(words, reading=''):
    ids = fa._pronunciations({'words': words, 'reading': reading})
    return [''.join(fa.LABELS[c] for c in w) for w in ids]


class WordAlignment(unittest.TestCase):
    def test_writing_systems(self):
        self.assertEqual(sounds(['重', '庆']), ['chong', 'qing'])
        self.assertEqual(sounds(['테', '스', '트']), ['te', 'seu', 'teu'])
        self.assertEqual(sounds(['Ångström', 'Łódź', 'straße', 'Việt']), ['angstrom', 'lodz', 'strasse', 'viet'])
        self.assertEqual(sounds(['Проверка', 'δοκιμή', 'سلم']), ['proverka', 'dokimi', 'slm'])
        self.assertEqual(sounds(['空', 'を', '見', 'た'], 'so ra wo mi ta'), ['sora', 'wo', 'mi', 'ta'])
        self.assertEqual(sounds(['空', 'を', '見', 'た'], 'unrelated'), ['', 'o', '', 'ta'])
        self.assertEqual(sounds(['（a', 'b）', 'x']), ['', '', 'x'])

    def fixture(self, words, shifts):
        # Each test word consists of two or more unambiguous acoustic peaks.
        stamps = [4 + i * 3 for i in range(len(words))]
        marks = [s + d for s, d in zip(stamps, shifts)]
        lp = np.full(((stamps[-1]+8)*50, len(fa.LABELS)), -18., dtype=np.float32)
        lp[:, fa.BLANK] = lp[:, fa.STAR] = 0
        lines = []
        for i, (start, label) in enumerate(zip(stamps, words)):
            seq = label.split()
            line = dict(start=marks[i], next=marks[i+1] if i+1 < len(marks) else marks[i]+4, words=seq)
            for j, token in enumerate(fa._pronunciations(line)):
                for k, c in enumerate(token):
                    t = start*50+2+j*30+k*2
                    lp[t, fa.BLANK] = -18
                    lp[t, c] = 0
            lines.append(line)
        return fa.align(lp, lines)

    def test_cross_cue_in_both_directions(self):
        labels = ['alpha bravo', 'charlie delta', 'echo fox', 'golf hotel', 'india juliet', 'kilo lima']
        for delta in (-3, 3):
            out = self.fixture(labels, [delta]*len(labels))
            for i, r in enumerate(out):
                self.assertAlmostEqual(r['anchor'], 4 + 3*i)
                self.assertAlmostEqual(r['words'][1][0], 4.6 + 3*i)

    def test_nearby_chorus_cannot_vote_for_itself(self):
        out = self.fixture(['alpha bravo']*6, [0]*6)
        self.assertTrue(all('anchor' not in r for r in out))
        self.assertEqual([r['words'][0][0] for r in out], [4, 7, 10, 13, 16, 19])

    def test_multiple_scripts_on_normal_cues(self):
        labels = ['测 试', 'かな メモ', '테 스트', 'папка тест', 'δοκιμή φως', 'ألف باب', 'été café']
        out = self.fixture(labels, [0]*len(labels))
        for i, r in enumerate(out):
            self.assertNotIn('anchor', r)
            self.assertAlmostEqual(r['words'][0][0], 4+3*i)
            self.assertAlmostEqual(r['words'][1][0], 4.6+3*i)

    def test_silence_and_unsupported_input_are_not_evidence(self):
        lp = np.full((1200, len(fa.LABELS)), -25., np.float32)
        lp[:, fa.BLANK] = lp[:, fa.STAR] = 0.
        lines = [dict(start=2*i, next=2*i+2, words=w) for i,w in enumerate([[], ['42'], ['alpha'], ['bravo']])]
        out = fa.align(lp, lines)
        self.assertFalse(any(r['conf'] or 'anchor' in r for r in out))


if __name__ == '__main__':
    unittest.main()
