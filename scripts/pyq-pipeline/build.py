#!/usr/bin/env python3
"""Build final import JSON files from extracted records.

- deterministic question types by (year, subject, qnum) — verified against the
  corpus (2020: per-subject 21-25 numerical; 2021-24: 21-30/51-60/81-90;
  2025-26: 21-25/46-50/71-75; 2019: all MCQ)
- option text extraction with strict cleanliness validation, placeholder
  fallback (the original-paper image is the authoritative rendering)
- chapter classification: old-corpus fuzzy match + keyword classifier
"""
import json
import glob
import os
import re
import sys
from difflib import SequenceMatcher

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
OUT = '/home/z/my-project/pyq_out'
REPO = '/home/z/my-project/repo'

# ---------------------------------------------------------------- types
def detect_numbering(records):
    """Per-session scheme + per-subject section ranges.

    Returns {(year, date, shift): {'scheme': 'subject'|'continuous',
                                   'ranges': {subject: (lo, hi)}}}.
    'subject'  = every subject numbered from 1 (section = 1-30 / 1-25)
    'continuous' = sections partition 1-90 / 1-75, subject order VARIES
    (e.g. 2023 April papers run math 1-30, physics 31-60, chemistry 61-90).
    """
    out = {}
    sess = {}
    for r in records:
        key = (r['year'], r['date'], r['shift'])
        sess.setdefault(key, {}).setdefault(r['subjectKey'], []).append(r['qnum'])
    for key, subs in sess.items():
        year = key[0]
        sec_len = 25 if year in (2020, 2025, 2026) else 30
        mins = {s: min(v) for s, v in subs.items()}
        if sum(1 for m in mins.values() if m <= 5) >= 2 and len(mins) >= 2:
            ranges = {s: (1, sec_len) for s in subs}
            scheme = 'subject'
        else:
            scheme = 'continuous'
            ranges = {}
            for s, m in mins.items():
                idx = 0 if m <= 5 else (1 if 20 <= m <= 36 else (2 if 45 <= m <= 66 else 0))
                lo = idx * sec_len + 1
                ranges[s] = (lo, lo + sec_len - 1)
        out[key] = {'scheme': scheme, 'ranges': ranges}
    return out


def question_type(year, subject, qnum, sess_info=None):
    if year == 2019:
        return 'mcq_single'  # 2019 papers had no numerical section
    n_num = 5 if year in (2020, 2025, 2026) else 10
    rng = ((sess_info or {}).get('ranges') or {}).get(subject, (1, 30))
    hi = rng[1]
    return 'numerical' if hi - n_num + 1 <= qnum <= hi else 'mcq_single'


# ---------------------------------------------------------------- options
CLEAN_OPT = re.compile(r'^[A-Za-z0-9\s.,:;()%×÷±–—+\-*/=<>\u2192\u21d2\u00b0\u03bc\u03b1\u03b2\u03b3\u03c0\u03a9\u03bb\u03b8\u03c1\u03c3\u03c9\u0394\u03b5\u03c6\u03c8\u221a\u221e\u2264\u2265\u2260\u2192\'\"]+$')

def extract_options(qtext, n=4):
    """Try to pull clean option texts; return None if any option is not clean."""
    # find the last complete run of (1)..(4) markers
    pos = {}
    for i in range(1, n + 1):
        ms = list(re.finditer(r'\(\s*%d\s*\)' % i, qtext))
        if not ms:
            return None
        pos[i] = ms[-1].end()
    order = sorted(pos.items(), key=lambda kv: kv[1])
    texts = []
    for idx, (i, start) in enumerate(order):
        end = order[idx + 1][1] - len(re.match(r'.*', qtext[max(0, order[idx+1][1]-12):order[idx+1][1]]).group(0)) if idx + 1 < len(order) else len(qtext)
        # simpler: slice between marker ends
    # simpler slicing: between consecutive marker end positions
    spans = sorted((i, pos[i]) for i in pos)
    for idx, (i, start) in enumerate(spans):
        end = spans[idx + 1][1] - (spans[idx + 1][1] - spans[idx + 1][1]) if False else None
    # (kept simple below)
    keys = sorted(pos)
    for idx, i in enumerate(keys):
        start = pos[i]
        # end at the START of the next marker
        if idx + 1 < len(keys):
            nxt = keys[idx + 1]
            ms = list(re.finditer(r'\(\s*%d\s*\)' % nxt, qtext))
            # last occurrence before... actually use end boundary: last marker of nxt
            end = ms[-1].start() if ms else len(qtext)
        else:
            end = len(qtext)
        t = qtext[start:end]
        t = re.sub(r'^[\s.:;-]+|[\s.:;-]+$', '', t)
        if not t or len(t) > 90 or t.count('\n') > 3:
            return None
        # collapse whitespace
        t = re.sub(r'\s*\n\s*', ' ', t)
        # strip trailing Ans markers or blank markers
        t = re.sub(r'(_{2,}|\u2013{2,}|-{3,}).*$', '', t).strip()
        if not CLEAN_OPT.match(t):
            return None
        texts.append((i, t))
    if len(texts) != n:
        return None
    texts.sort(key=lambda kv: kv[0])
    return [t for _, t in texts]


# ---------------------------------------------------------------- chapters
def load_taxonomy():
    with open(os.path.join(REPO, 'data/taxonomy.json')) as f:
        tax = json.load(f)
    chapters = []
    for s in tax['subjects']:
        for ch in s['chapters']:
            chapters.append(ch['key'])
    return set(chapters)


def norm_words(t):
    return re.sub(r'[^a-z0-9 ]', ' ', t.lower()).split()


def load_old_corpus():
    """Old (ExamSIDE-sourced) corpus for fuzzy chapter matching."""
    out = []
    d = os.path.join(REPO, 'data/questions')
    for fn in os.listdir(d):
        if not fn.endswith('.json'):
            continue
        with open(os.path.join(d, fn)) as f:
            try:
                items = json.load(f)
            except Exception:
                continue
        for q in items:
            ch = q.get('chapterKey')
            if not ch:
                continue
            yr = q.get('sourceYear')
            sub = q.get('subjectKey')
            words = norm_words(q.get('text', '')[:400])
            out.append((yr, sub, set(words), ch))
    return out


KEYWORDS = {
    'physics': {
        'physics:units-and-measurements': ['dimension', 'significant figure', 'least count', 'vernier', 'screw gauge', 'percentage error', 'si unit'],
        'physics:kinematics': ['projectile', 'velocity-time graph', 'acceleration', 'displacement', 'relative velocity', 'uniform motion', 'retardation'],
        'physics:laws-of-motion': ['friction', 'newton', 'tension', 'free body', 'inclined plane', 'coefficient of friction', 'pulley', 'normal reaction'],
        'physics:work-energy-power': ['work done', 'kinetic energy', 'potential energy', 'power', 'conservative force', 'spring constant'],
        'physics:rotational-motion': ['moment of inertia', 'angular momentum', 'torque', 'centre of mass', 'radius of gyration', 'rolling', 'angular velocity', 'angular acceleration'],
        'physics:gravitation': ['gravitational', 'escape velocity', 'satellite', 'orbit', 'kepler', 'geostationary', 'acceleration due to gravity'],
        'physics:properties-of-solids-and-liquids': ["young's modulus", 'young modulus', 'stress', 'strain', 'bulk modulus', 'elastic', 'poisson', 'surface tension', 'viscosity', 'terminal velocity'],
        'physics:thermodynamics': ['carnot', 'isothermal', 'adiabatic', 'isobaric', 'isochoric', 'entropy', 'heat engine', 'refrigerator', 'specific heat', 'calorimeter', 'thermodynamic'],
        'physics:kinetic-theory': ['rms speed', 'ideal gas', 'molecule', 'mean free path', 'degree of freedom', 'internal energy of', 'molar specific heat', 'kinetic theory'],
        'physics:oscillations': ['simple harmonic', 'shm', 'pendulum', 'oscillation', 'amplitude', 'time period', 'phase difference', 'spring-block'],
        'physics:waves': ['wave', 'frequency', 'wavelength', 'sound', 'doppler', 'resonance', 'harmonic', 'beat', 'organ pipe', 'string', 'interference of sound', 'echo'],
        'physics:electrostatics': ['charge', 'electric field', 'potential', 'capacitor', 'capacitance', 'coulomb', 'dipole', 'flux', 'gauss', 'dielectric'],
        'physics:current-electricity': ['current', 'resistance', 'resistivity', 'ohm', 'wheatstone', 'potentiometer', 'meter bridge', 'emf', 'internal resistance', 'battery', 'kirchhoff'],
        'physics:magnetic-effects-of-current': ['magnetic field', 'solenoid', 'biot', 'ampere', 'cyclotron', 'galvanometer', 'toroid', 'lorentz'],
        'physics:magnetism-and-matter': ['magnet', 'magnetic moment', 'hysteresis', 'paramagnetic', 'diamagnetic', 'ferromagnetic', 'bar magnet', 'curie'],
        'physics:electromagnetic-induction': ['inductance', 'induced', 'emf', 'faraday', 'lenz', 'flux linkage', 'mutual inductance', 'eddy current'],
        'physics:alternating-current': ['alternating', 'reactance', 'impedance', 'lc circuit', 'resonan', 'rms', 'power factor', 'transformer', 'choke'],
        'physics:electromagnetic-waves': ['electromagnetic wave', 'displacement current', 'poynting', 'radiation pressure', 'intensity of an electromagnetic'],
        'physics:ray-optics': ['lens', 'mirror', 'refract', 'prism', 'focal length', 'total internal reflection', 'microscope', 'telescope', 'image', 'optical'],
        'physics:wave-optics': ['interference', 'diffraction', 'young', 'double slit', 'polariz', 'brewster', 'fringe', 'coherent', 'malus'],
        'physics:dual-nature-of-matter': ['photoelectric', 'photon', 'de broglie', 'work function', 'stopping potential', 'threshold', 'einstein equation'],
        'physics:atoms-and-nuclei': ['bohr', 'hydrogen atom', 'energy level', 'transition', 'spectral', 'balmer', 'lyman', 'rydberg', 'rutherford'],
        'physics:atoms-and-nuclei': ['nucleus', 'half life', 'radioactive', 'decay constant', 'fission', 'fusion', 'binding energy', 'mass defect', 'alpha decay', 'beta decay'],
        'physics:electronic-devices': ['diode', 'transistor', 'logic gate', 'semiconductor', 'p-n', 'pn junction', 'zener', 'amplifier', 'doping', 'rectifier', 'boolean'],
        'physics:communication-systems': ['modulation', 'carrier wave', 'antenna', 'signal bandwidth', 'amplitude modulation', 'demodulat'],
    },
    'chemistry': {
        'chemistry:some-basic-concepts': ['mole', 'molarity', 'molality', 'stoichiometric', 'empirical formula', 'limiting reagent', 'percentage composition'],
        'chemistry:atomic-structure': ['orbital', 'quantum number', 'electron', 'bohr', 'heisenberg', 'schrodinger', 'radial', 'azimuthal', 'node'],
        'chemistry:chemical-bonding': ['hybrid', 'bond order', 'molecular orbital', 'vsepr', 'lone pair', 'dipole moment', 'resonance struct', 'bond angle', 'isoelectronic', 'sigma bond', 'pi bond'],
        'chemistry:states-of-matter': ['gas', 'ideal gas', 'vanderwaal', 'critical temperature', 'compressibility', 'liquid', 'vapour pressure', 'boiling'],
        'chemistry:thermodynamics': ['enthalpy', 'entropy', 'gibbs', 'hess', 'spontane', 'internal energy', 'calorim', 'heat of', 'bomb calorimeter', 'work done'],
        'chemistry:equilibrium': ['equilibrium constant', 'le chatelier', 'ph of', 'buffer', 'hydrolysis', 'solubility product', 'ksp', 'dissociation constant', 'ka ', 'kb '],
        'chemistry:redox-reactions': ['oxidation number', 'oxidation state', 'redox', 'disproportionation', 'n-factor', 'equivalent weight', 'titration', 'faraday', 'electrolysis', 'electrode potential', 'nernst', 'galvanic', 'cell potential', 'emf of'],
        'chemistry:chemical-kinetics': ['rate constant', 'order of reaction', 'activation energy', 'arrhenius', 'half life', 'first order', 'zero order', 'rate law'],
        'chemistry:solutions': ['colligative', 'osmotic', 'raoult', 'vapour pressure of solution', 'mole fraction', 'freezing point', 'boiling point elevation', 'henry'],
        'chemistry:periodic-table': ['ionisation enthalpy', 'ionization energy', 'electron gain', 'electronegativity', 'atomic radius', 'periodic trend', 'group 15', 'group 16', 'group 17', 'group 18', 'alkali', 'alkaline earth', 'lanthanoid contraction', 'diagonal relationship'],
        'chemistry:hydrogen': ['hydride', 'heavy water', 'hydrogen peroxide', 'isotope of hydrogen', 'water gas', 'h2o2'],
        'chemistry:s-block-elements': ['sodium', 'potassium', 'calcium', 'magnesium', 'bicarbonate', 'plaster of paris', 'gypsum', 'solvay', 'caustic', 'lime'],
        'chemistry:p-block-elements': ['boron', 'aluminium', 'carbon', 'silicon', 'nitrogen', 'phosphorus', 'sulphur', 'sulfur', 'chlorine', 'halogen', 'xenon', 'interhalogen', 'noble gas', 'ozone', 'silicate', 'zeolite', 'graphite', 'fullerene', 'diborane', 'borax', 'carbide'],
        'chemistry:d-and-f-block-elements': ['transition element', 'lanthanoid', 'actinoid', 'd-block', 'f-block', 'potassium dichromate', 'permanganate', 'kmno4', 'k2cr2o7'],
        'chemistry:coordination-compounds': ['ligand', 'complex', 'coordination sphere', 'crystal field', 'cft', 'spectrochemical', 'isomer', 'geometrical isomer', 'iupac name of the complex', 'hybridisation of the central', 'magnetic moment'],
        'chemistry:salt-analysis': ['ore', 'roasting', 'smelting', 'calcination', 'refining', 'blast furnace', 'extraction of metal', 'gangue', 'flux', 'slag', 'electrolytic reduction'],
        'chemistry:environmental-chemistry': ['pollutant', 'ozone depletion', 'acid rain', 'greenhouse', 'smog', 'bod', 'cod', 'eutrophic'],
        'chemistry:some-basic-concepts': ['chromatography', 'distillation', 'crystallisation', 'crystallization', 'sublimation', 'empirical and molecular', 'kjeldahl', 'carius', 'duma', 'liebig'],
        'chemistry:hydrocarbons': ['alkane', 'alkene', 'alkyne', 'markovnikov', 'ozonolysis', 'cracking', 'isomerisation', 'combustion of hydrocarbon', 'aromatic', 'benzene', 'substitution reaction of', 'addition reaction', 'anti-markovnikov'],
        'chemistry:haloalkanes': ['haloalkane', 'haloarene', 'sn1', 'sn2', 'alkyl halide', 'grignard', 'aryl halide', 'freon'],
        'chemistry:alcohols-phenols-ethers': ['alcohol', 'phenol', 'ether', 'lucas reagent', 'williamson', 'kolbe', 'reimer', 'fermentation', 'dehydrat'],
        'chemistry:aldehydes-ketones': ['aldehyde', 'ketone', 'aldol', 'cannizzaro', 'tollen', 'fehling', 'acetal', 'ketal', 'gem di', 'hvz', 'rosexmund', 'clemmensen', 'wolff'],
        'chemistry:carboxylic-acids': ['carboxylic acid', 'ester', 'amide', 'anhydride', 'acid chloride', 'decarboxylation', 'hell volhard', 'esterification'],
        'chemistry:amines': ['amine', 'hinsberg', 'carbylamine', 'diazonium', 'gabriel', 'hofmann', 'coupling reaction', 'aniline', 'azo'],
        'chemistry:biomolecules': ['carbohydrate', 'glucose', 'amino acid', 'protein', 'nucleic acid', 'dna', 'rna', 'vitamin', 'enzyme', 'lipid', 'peptide', 'zwitter'],
        'chemistry:polymers': ['polymer', 'monomer', 'copolymer', 'addition polymerisation', 'condensation polymerisation', 'nylon', 'teflon', 'bakelite', 'pvc', 'rubber', 'biodegradable polymer'],
        'chemistry:chemistry-in-everyday-life': ['drug', 'antacid', 'antibiotic', 'detergent', 'soap', 'artificial sweetener', 'tranquilizer', 'analgesic', 'antiseptic', 'insect repel'],
        'chemistry:basic-principles-of-organic-chemistry': ['inductive effect', 'resonance effect', 'hyperconjugation', 'electrophile', 'nucleophile', 'homolytic', 'heterolytic', 'carbocation', 'carbanion', 'free radical', 'isomerism', 'stereoisomer', 'chiral', 'enantiomer', 'racemic', 'tautom', 'functional group', 'nomenclature', 'iupac name'],
        'chemistry:surface-chemistry': ['adsorption', 'catalyst', 'colloid', 'micelle', 'emulsion', 'tyndall', 'brownian', 'physisorption', 'chemisorption', 'peptization', 'coagulation'],
    },
    'mathematics': {
        'mathematics:sets-relations-functions': ['set ', 'subset', 'union', 'intersection', 'relation', 'function', 'domain', 'range', 'one-one', 'onto', 'bijective', 'equivalence relation', 'inverse of', 'piecewise'],
        'mathematics:complex-numbers': ['complex number', 'argand', 'modulus of z', 'conjugate', 'imaginary', 'root of unity', 'iangle'],
        'mathematics:complex-numbers': ['quadratic', 'roots of the equation', 'discriminant', 'common root', 'sum of the roots', 'product of the roots'],
        'mathematics:sequences-series': ['arithmetic progression', 'geometric progression', 'harmonic', 'series', 'sum of first', 'nth term', 'am-gm', 'mean of'],
        'mathematics:permutations-combinations': ['permutation', 'combination', 'arrangement', 'selection', 'ways', 'factorial', 'distinct', 'choose'],
        'mathematics:binomial-theorem': ['binomial', 'expansion', 'coefficient of x', 'middle term', 'term independent', 'general term'],
        'mathematics:matrices-determinants': ['matrix', 'matrices', 'determinant', 'adjoint', 'inverse of a', 'singular', 'trace', 'skew', 'symmetric matrix', 'system of linear equations', 'system of equations', 'consistent'],
        'mathematics:mathematical-reasoning': ['tautology', 'logical', 'contrapositive', 'converse', 'truth table', 'proposition', 'negation', 'equivalent statement', 'p and q', 'p or q', 'p q'],
        'mathematics:trigonometry': ['sin', 'cos', 'tan', 'cosec', 'sec ', 'cot ', 'trigonometric', 'inverse trigonometric', 'general solution'],
        'mathematics:coordinate-geometry': ['straight line', 'slope', 'intercept', 'angle between the lines', 'concurrent', 'orthocentre', 'centroid', 'incentre', 'circumcentre', 'distance of the point', 'locus'],
        'mathematics:circles': ['circle', 'tangent to the circle', 'chord', 'radical axis', 'centre of the circle', 'radius of the circle'],
        'mathematics:conic-sections': ['parabola', 'ellipse', 'hyperbola', 'eccentricity', 'latus rectum', 'directrix', 'focus', 'foci', 'asymptote', 'conjugate hyperbola'],
        'mathematics:limits-continuity-differentiability': ['limit', 'continuous', 'differentiable', 'discontinuous', 'greatest integer', 'left hand', 'right hand'],
        'mathematics:application-of-derivatives': ['derivative', 'differentiate', 'tangent to the curve', 'normal to the curve', 'rate of change', 'maxima', 'minima', 'monotonic', 'increasing function', 'decreasing function', 'rolle', 'lagrange', 'mean value', 'critical point', 'local maximum', 'local minimum'],
        'mathematics:integral-calculus': ['integral', 'integration', 'antiderivative', 'definite integral', 'area of the region', 'area bounded', 'dx', 'substitution'],
        'mathematics:differential-equations': ['differential equation', 'dy/dx', 'order of the differential', 'degree of the differential', 'integrating factor', 'homogeneous differential', 'variable separable'],
        'mathematics:vectors': ['vector', 'dot product', 'cross product', 'scalar', 'unit vector', 'position vector', 'projection', 'coplanar', 'magnitude of'],
        'mathematics:three-dimensional-geometry': ['plane', 'line in space', 'direction ratio', 'direction cosine', 'shortest distance between', 'distance of the point from the plane', 'angle between two planes', 'skew', 'parallel to the plane', 'image of the point'],
        'mathematics:statistics': ['mean of', 'variance', 'standard deviation', 'median', 'mode', 'mean deviation', 'observation'],
        'mathematics:probability': ['probability', 'dice', 'coin', 'ball', 'card', 'random variable', 'binomial distribution', 'bayes', 'independent events', 'mutually exclusive', 'conditional prob', 'expected value'],
    },
}

SUBJECT_DEFAULT = {
    'physics': 'physics:kinematics',
    'chemistry': 'chemistry:basic-principles-of-organic-chemistry',
    'mathematics': 'mathematics:sets-relations-functions',
}


def classify_keywords(subject, text):
    scores = {}
    for ch, kws in KEYWORDS.get(subject, {}).items():
        s = 0
        for kw in kws:
            if kw in text:
                s += 3 if len(kw) > 12 else 2
        if s:
            scores[ch] = s
    if not scores:
        return SUBJECT_DEFAULT[subject], 0
    best = max(scores, key=scores.get)
    return best, scores[best]


def classify_fuzzy(subject, year, words, old):
    best = (0, None)
    wl = len(words)
    for (yr, sub, ow, ch) in old:
        if sub != subject or (yr and year and yr != year):
            continue
        if not ow:
            continue
        inter = len(words & ow)
        denom = max(1, min(wl, len(ow)))
        j = inter / denom
        if j > best[0]:
            best = (j, ch)
    return best[1], best[0]


# ---------------------------------------------------------------- text cleanup
def clean_qtext(t):
    t = re.sub(r'[\ue000-\uf8ff]', '', t)
    t = re.sub(r'[ \t]+', ' ', t)
    t = re.sub(r'\n{3,}', '\n\n', t)
    t = t.strip()
    return t


def main():
    tax = load_taxonomy()
    print(f'taxonomy chapters: {len(tax)}')
    old = load_old_corpus()
    print(f'old corpus for fuzzy matching: {len(old)}')
    from collections import defaultdict
    fuzzy_used = defaultdict(int)

    files = sorted(glob.glob(os.path.join(OUT, 'records_*.jsonl')))
    # pre-scan for per-session numbering schemes
    all_recs = []
    for f in files:
        with open(f) as fh:
            for line in fh:
                all_recs.append(json.loads(line))
    schemes = detect_numbering(all_recs)
    for k, v in sorted(schemes.items()):
        if v['scheme'] == 'subject':
            print('   per-subject numbering:', k)
    final = []
    stats = defaultdict(int)
    for r in all_recs:
                year, subject, qnum = r['year'], r['subjectKey'], r['qnum']
                sess_info = schemes.get((year, r['date'], r['shift']))
                qtype = question_type(year, subject, qnum, sess_info)
                if r['answerKind'] == 'bonus' or r['answerKind'] is None:
                    stats['skipped_answer'] += 1
                    continue
                # multi-correct answers override the section-based type
                if r['answerKind'] == 'multi' and len(r['answerVal']) >= 2 and max(r['answerVal']) <= 6:
                    qtype = 'mcq_multi'
                if not r['qImgs'] and not r['sImgs']:
                    stats['skipped_noimg'] += 1
                    continue
                nOpts = r.get('nOpts', 4)
                opts = None
                if qtype == 'mcq_single':
                    opts = extract_options(r['qText'], 4)
                elif qtype == 'mcq_multi':
                    n_o = 6 if (r['answerKind'] == 'multi' and max(r['answerVal']) > 4) else 4
                    opts = extract_options(r['qText'], n_o)
                correct = None
                numAns = None
                tol = None
                if qtype == 'mcq_single':
                    if r['answerKind'] == 'mcq':
                        correct = [r['answerVal'] - 1]
                    elif r['answerKind'] == 'numerical':
                        v = int(r['answerVal'])
                        correct = [v - 1] if 1 <= v <= 6 else None
                    if correct is None:
                        stats['skipped_badmcq'] += 1
                        continue
                elif qtype == 'mcq_multi':
                    if r['answerKind'] == 'multi':
                        correct = [n - 1 for n in r['answerVal']]
                    elif r['answerKind'] == 'mcq':
                        correct = [r['answerVal'] - 1]
                    else:
                        stats['skipped_badmulti'] += 1
                        continue
                else:  # numerical
                    if r['answerKind'] == 'numerical':
                        numAns = r['answerVal']
                    elif r['answerKind'] == 'numerical_range':
                        numAns, tol = r['answerVal']
                    elif r['answerKind'] == 'mcq':
                        numAns = float(r['answerVal'])
                    elif r['answerKind'] == 'multi':
                        stats['skipped_badnum'] += 1
                        continue
                    if numAns is None:
                        stats['skipped_badnum'] += 1
                        continue

                # chapter classification
                text = clean_qtext(r['qText'])
                words = set(norm_words(text[:400]))
                ch, score = classify_fuzzy(subject, year, words, old)
                if ch is None or score < 0.55:
                    ch2, score2 = classify_keywords(subject, text.lower())
                    if ch is None or score2 >= 2:
                        ch = ch2
                        stats['kw_classified'] += 1
                    else:
                        stats['fuzzy_classified'] += 1
                else:
                    stats['fuzzy_classified'] += 1
                if ch not in tax:
                    ch = SUBJECT_DEFAULT[subject]
                    stats['default_chapter'] += 1

                # options: real or placeholder
                if (qtype == 'mcq_single' or qtype == 'mcq_multi') and opts is None:
                    n_o = 6 if (qtype == 'mcq_multi' and r.get('answerKind') == 'multi' and max(r['answerVal']) > 4) else 4
                    opts = [f'({i})' for i in range(1, n_o + 1)]
                    stats['placeholder_opts'] += 1
                elif opts:
                    stats['real_opts'] += 1

                time_hint = '09:30' if r['shift'] == 'Morning' else '14:30'
                sol_body = clean_qtext(r['sText'])
                if not r['sImgs'] and len(sol_body) < 20:
                    sol_body = ('The printed solution for this question in the Career Point source PDF '
                                'is visual-only. Solve it from the original question shown above and verify '
                                'your answer against the recorded correct answer.')
                elif len(sol_body) < 20:
                    sol_body = 'Refer to the worked solution shown in the original solution image below.'
                final.append({
                    'publicId': r['publicId'].replace('-A', '').replace('-B', ''),
                    'subjectKey': subject,
                    'chapterKey': ch,
                    'type': qtype,
                    'text': text if len(text) >= 10 else '(See original question image)',
                    'options': opts,
                    'correctOptions': correct,
                    'numericalAnswer': numAns,
                    'numericalTolerance': tol,
                    'difficulty': 'medium',
                    'sourceExam': 'JEE Main',
                    'sourceYear': year,
                    'sourceDate': f"{r['date']} {time_hint}",
                    'sourceShift': r['shift'],
                    'sourceQuestionNumber': qnum,
                    'sourceReference': f'Career Point JEE Main {year} paper — {r["date"]} {r["shift"]} shift, Q.{qnum} (original PDF)',
                    'tags': [],
                    'qImgs': r['qImgs'],
                    'sImgs': r['sImgs'],
                    'solutionBody': sol_body,
                })
                stats['total'] += 1

    print(dict(stats))
    # dedupe publicIds
    seen = set()
    deduped = []
    for r in final:
        pid = r['publicId']
        if pid in seen:
            stats['dup_pid'] += 1
            pid = pid + 'x'
            r['publicId'] = pid
        seen.add(pid)
        deduped.append(r)
    print('final total:', len(deduped))
    outdir = os.path.join(OUT, 'import')
    os.makedirs(outdir, exist_ok=True)
    with open(os.path.join(outdir, 'all_questions.json'), 'w') as f:
        json.dump(deduped, f, ensure_ascii=False)
    # split into batches of 150 for the admin API
    for i in range(0, len(deduped), 150):
        with open(os.path.join(outdir, f'batch_{i//150:03d}.json'), 'w') as f:
            json.dump(deduped[i:i + 150], f, ensure_ascii=False)
    print('batches written:', (len(deduped) + 149) // 150)


if __name__ == '__main__':
    main()
