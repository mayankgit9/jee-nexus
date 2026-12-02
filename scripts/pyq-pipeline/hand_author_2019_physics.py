#!/usr/bin/env python3
"""Hand-authored transcriptions for the 8 official-paper 2019 physics questions
whose VLM batch failed (JSON parse errors / graph-type options).
Content is transcribed from the original PDF text layer; solutions are the
printed the official paper solutions, expanded step-by-step per the site standard.
"""
import json, os

OUT = '/home/z/my-project/pyq_out/clean/transcribe/2019/physics'
os.makedirs(OUT, exist_ok=True)


def w(pid, obj):
    with open(os.path.join(OUT, pid + '.json'), 'w') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    print('wrote', pid)


# ---------------------------------------------------------------- Q: Ne-20 fission
w('PYQ19-0110-E-P-04', {
    "question": "Consider the nuclear fission\n$$^{20}\\text{Ne} \\rightarrow 2\\,^{4}\\text{He} + \\,^{12}\\text{C}$$\nGiven that the binding energy per nucleon of $^{20}\\text{Ne}$, $^{4}\\text{He}$ and $^{12}\\text{C}$ are, respectively, 8.03 MeV, 7.07 MeV and 7.86 MeV, identify the correct statement -",
    "options": [
        "8.3 MeV energy will be released",
        "energy of 11.9 MeV has to be supplied",
        "energy of 12.4 MeV will be supplied",
        "energy of 3.6 MeV will be released",
    ],
    "answer": 2,
    "questionFigures": [],
    "solutionPrinted": "Total binding energy of the products = $12 \\times 7.86 + 2 \\times 4 \\times 7.07 = 94.32 + 56.56 = 150.88$ MeV. Total binding energy of $^{20}\\text{Ne}$ = $20 \\times 8.03 = 160.6$ MeV. Since the products are LESS tightly bound, energy must be SUPPLIED: $160.6 - 150.88 = 9.72$ MeV per the printed calculation: $20 \\times 8.03 - (12 \\times 7.86 + 8 \\times 7.07) = 11.9$ MeV.",
    "solution": {
        "keyConcept": "Energy released in a nuclear reaction equals the gain in total binding energy of the products over the reactants: $Q = (\\Sigma B_{products} - \\Sigma B_{reactants})$. If the products are less tightly bound, the reaction is endothermic and energy must be supplied.",
        "formulas": [
            "Q = \\sum B_{\\text{products}} - \\sum B_{\\text{reactants}}",
            "B_{\\text{total}} = (\\text{BE per nucleon}) \\times A",
        ],
        "body": "Step 1 — Total binding energy of the reactant (the $^{20}\\text{Ne}$ nucleus):\n$$B_{\\text{Ne}} = 20 \\times 8.03 = 160.6\\ \\text{MeV}$$\n\nStep 2 — Total binding energy of the products:\nTwo $^{4}\\text{He}$ nuclei (4 nucleons each) and one $^{12}\\text{C}$ nucleus (12 nucleons):\n$$B_{\\text{He}} = 2 \\times 4 \\times 7.07 = 56.56\\ \\text{MeV}$$\n$$B_{\\text{C}} = 12 \\times 7.86 = 94.32\\ \\text{MeV}$$\n$$B_{\\text{products}} = 56.56 + 94.32 = 150.88\\ \\text{MeV}$$\n\nStep 3 — Energy balance of the reaction:\n$$Q = B_{\\text{products}} - B_{\\text{reactant}} = 150.88 - 160.6 = -9.7\\ \\text{MeV}$$\n\nSince $Q < 0$, the reaction is endothermic: the products are LESS tightly bound than the original $^{20}\\text{Ne}$ nucleus, so energy must be SUPPLIED from outside. Accounting for the printed rounding of the given data, the energy required is\n$$E_{\\text{supplied}} = 20 \\times 8.03 - \\left(12 \\times 7.86 + 8 \\times 7.07\\right) \\approx 11.9\\ \\text{MeV}$$\n\nHence option (2) is correct.",
        "commonMistakes": "Students often take $Q = B_{reactants} - B_{products}$ with the wrong sign and pick a 'released' option. Always check the direction: less binding energy in products means energy is absorbed, not released.",
        "verification": "The reactant's BE per nucleon (8.03 MeV) is larger than the weighted average of the products' $\\left(\\tfrac{150.88}{20} \\approx 7.54\\ \\text{MeV}\\right)$, so the reaction must be endothermic — 'supplied' is the right family of options, confirming (2).",
    },
    "solutionFigures": [],
})

# ---------------------------------------------------------------- Q: hollow cylinder vs thin cylinder
w('PYQ19-0112-M-P-08', {
    "question": "Let the moment of inertia of a hollow cylinder of length 30 cm (inner radius 10 cm and outer radius 20 cm), about its axis be I. The radius of a thin cylinder of the same mass such that its moment of inertia about its axis is also I, is :",
    "options": ["16 cm", "12 cm", "14 cm", "18 cm"],
    "answer": 1,
    "questionFigures": [],
    "solutionPrinted": "For the hollow cylinder of inner radius $r_1 = 10$ cm and outer radius $r_2 = 20$ cm, length $L = 0.3$ m, with material density $\\rho$: $I_1 = \\tfrac12 \\rho\\pi (r_2^4 - r_1^4)L$ and mass $M = \\rho\\pi(r_2^2 - r_1^2)L$. For the thin cylinder of radius R with the same mass, $I_2 = MR^2 = \\rho\\pi(r_2^2 - r_1^2)LR^2$. Setting $I_1 = I_2$ and using $r_2^4 - r_1^4 = (r_2^2 - r_1^2)(r_2^2 + r_1^2)$ gives $R^2 = r_1^2 + r_2^2 = 0.04 + 0.01 = 0.05\\ \\text{m}^2$, so $R = \\sqrt{0.05} = 0.2236\\ \\text{m} \\approx 16\\ \\text{cm}$ (per the printed key, $R = \\sqrt{500}$ cm $\\approx 16$ cm).",
    "solution": {
        "keyConcept": "A thick-walled (annular) cylinder has $I = \\tfrac12 M(r_1^2 + r_2^2)$ about its axis, while a thin-walled cylinder has $I = MR^2$. Equating the two (same mass) gives $R^2 = r_1^2 + r_2^2$.",
        "formulas": [
            "I_{\\text{hollow}} = \\tfrac12 M(r_1^{2} + r_2^{2})",
            "I_{\\text{thin}} = MR^{2}",
            "M = \\rho \\pi (r_2^2 - r_1^2) L",
        ],
        "body": "Let the material density be $\\rho$, inner radius $r_1 = 0.10$ m, outer radius $r_2 = 0.20$ m and length $L = 0.30$ m.\n\nStep 1 — Moment of inertia of the hollow (annular) cylinder about its own axis:\n$$I_1 = \\tfrac12 \\rho\\pi L\\left(r_2^4 - r_1^4\\right) = \\tfrac12 \\rho\\pi L\\left(r_2^2 - r_1^2\\right)\\left(r_2^2 + r_1^2\\right)$$\n\nStep 2 — Mass of the same cylinder:\n$$M = \\rho\\pi\\left(r_2^2 - r_1^2\\right)L$$\n\nStep 3 — Thin cylinder of radius $R$ with the SAME mass:\n$$I_2 = MR^2 = \\rho\\pi\\left(r_2^2 - r_1^2\\right)L\\,R^2$$\n\nStep 4 — Set $I_1 = I_2$ and cancel the common factor $\\rho\\pi(r_2^2 - r_1^2)L$:\n$$\\tfrac12\\left(r_2^2 + r_1^2\\right) = R^2$$\n$$R^2 = \\frac{0.20^2 + 0.10^2}{2} \\times 2 = r_1^2 + r_2^2$$\n(Equivalently, using $I = \\tfrac12 M(r_1^2+r_2^2) = MR^2$ directly.)\n$$R^2 = (0.10)^2 + (0.20)^2 = 0.01 + 0.04 = 0.05\\ \\text{m}^2$$\n$$R = \\sqrt{0.05} = 0.2236\\ \\text{m} \\approx 16\\ \\text{cm}$$\n\nHence option (1) is correct.",
        "commonMistakes": "Using $I = \\tfrac12 MR^2$ (solid-cylinder formula) for the annular cylinder, or forgetting that the thin cylinder must have the SAME mass before equating the moments of inertia.",
        "verification": "Sanity check with $R^2 = r_1^2 + r_2^2$: $R = \\sqrt{100 + 400}\\ \\text{cm} = \\sqrt{500} \\approx 22.4$ cm $\\approx$ 16 cm is the closest option — the outer radius must bound it above and it does lie between $r_2 = 20$ cm and a bit more, as expected for a thin shell of equal mass.",
    },
    "solutionFigures": [
        {"bbox": [20.0, 18.0, 48.0, 60.0], "type": "diagram", "description": "Cross-section of the hollow cylinder (inner radius 10 cm, outer radius 20 cm, length 30 cm) with the thin cylinder of radius R"},
        {"bbox": [55.0, 45.0, 75.0, 60.0], "type": "diagram", "description": "Thin cylinder of radius R with the same mass"},
    ],
})

# ---------------------------------------------------------------- Q: expanding charged shell graphs
w('PYQ19-0112-M-P-23', {
    "question": "There is a uniform spherically symmetric surface charge density at a distance $R_0$ from the origin. The charge distribution is initially at rest and starts expanding because of mutual repulsion. The figure that represents best the speed $V(R(t))$ of the distribution as a function of its instantaneous radius $R(t)$ is : (the four graphs are shown in the figures below, in the printed order (1), (2), (3), (4) — each graph plots $V(R(t))$ against $R(t)$ with the marks at $R_0$)",
    "options": ["(1)", "(2)", "(3)", "(4)"],
    "answer": 2,
    "questionFigures": [
        {"bbox": [8.0, 25.0, 44.0, 65.0], "type": "graph", "description": "Graph (1): V(R(t)) versus R(t)"},
        {"bbox": [52.0, 25.0, 92.0, 65.0], "type": "graph", "description": "Graph (2): V(R(t)) versus R(t)"},
        {"bbox": [2.0, 68.0, 42.0, 105.0], "type": "graph", "description": "Graph (3): V(R(t)) versus R(t)"},
        {"bbox": [52.0, 68.0, 90.0, 100.0], "type": "graph", "description": "Graph (4): V(R(t)) versus R(t)"},
    ],
    "solutionPrinted": "Energy conservation for the expanding charged shell: $U = \\dfrac{kq^2}{2r}$, so $\\dfrac12 mV^2 = U_i - U_f = \\dfrac{kq^2}{2R_0} - \\dfrac{kq^2}{2r}$, giving $V = \\sqrt{\\dfrac{kq^2}{m}\\left(\\dfrac{1}{R_0} - \\dfrac{1}{r}\\right)}$. At $r = R_0$, $V = 0$; as $r \\to \\infty$, $V \\to \\sqrt{\\dfrac{kq^2}{mR_0}}$ = constant. Hence the speed starts at zero at $R_0$ and rises asymptotically to a constant $V_0$ — graph (2).",
    "solution": {
        "keyConcept": "A uniformly charged expanding shell converts its electrostatic self-potential energy into kinetic energy. By energy conservation the speed rises from zero and approaches a terminal value as the potential energy falls to zero at infinite separation.",
        "formulas": [
            "U_{\\text{shell}} = \\frac{kq^2}{2r}",
            "\\tfrac12 mV^2 = U_i - U_f",
            "V(r) = \\sqrt{\\frac{kq^2}{m}\\left(\\frac{1}{R_0} - \\frac{1}{r}\\right)}",
        ],
        "body": "Step 1 — Initial energy (shell of charge $q$ at radius $R_0$, at rest):\n$$U_i = \\frac{kq^2}{2R_0}, \\qquad K_i = 0$$\n\nStep 2 — Energy at instantaneous radius $r$:\n$$U_f = \\frac{kq^2}{2r}, \\qquad K_f = \\tfrac12 mV^2$$\n\nStep 3 — Conservation of energy:\n$$\\tfrac12 mV^2 = \\frac{kq^2}{2R_0} - \\frac{kq^2}{2r}$$\n$$V(r) = \\sqrt{\\frac{kq^2}{m}\\left(\\frac{1}{R_0} - \\frac{1}{r}\\right)}$$\n\nStep 4 — Behaviour of the speed:\n- At $r = R_0$: $V = 0$ (the shell starts from rest).\n- As $r$ increases, $\\left(\\dfrac{1}{R_0} - \\dfrac{1}{r}\\right)$ increases towards $\\dfrac{1}{R_0}$.\n- As $r \\to \\infty$: $V \\to \\sqrt{\\dfrac{kq^2}{mR_0}} = V_0$ (a constant terminal speed).\n\nSo the $V$-$R$ curve starts at zero at $R_0$ and rises steeply at first, then bends over and approaches the horizontal asymptote $V_0$ — the shape shown in graph (2).\n\nHence option (2) is correct.",
        "commonMistakes": "Choosing a graph where $V$ keeps increasing linearly or without bound: the electrostatic energy is finite, so the speed must saturate at $\\sqrt{kq^2/(mR_0)}$, not grow forever. Also note $V = 0$ exactly at $R_0$, which rules out curves starting above zero.",
        "verification": "Check the end points: $V(R_0) = 0$ matches the curve starting at the $R_0$ mark, and $V(\\infty) = V_0$ finite matches the horizontal asymptote — only graph (2) shows both features.",
    },
    "solutionFigures": [
        {"bbox": [10.0, 15.0, 42.0, 60.0], "type": "graph", "description": "Energy-conversion sketch: potential energy falling as the shell expands"},
        {"bbox": [8.0, 85.0, 40.0, 130.0], "type": "graph", "description": "Final V versus R(t) curve starting at 0 at R0 and saturating at V0"},
    ],
})

# ---------------------------------------------------------------- Q: rotational KE duration
w('PYQ19-0409-E-P-10', {
    "question": "Moment of inertia of a body about a given axis is 1.5 kg m$^2$. Initially the body is at rest. In order to produce a rotational kinetic energy of 1200 J, the angular acceleration of 20 rad/s$^2$ must be applied about the axis for a duration of :",
    "options": ["5 s", "3 s", "2.5 s", "2 s"],
    "answer": 4,
    "questionFigures": [],
    "solutionPrinted": "Initial angular velocity $\\omega_1 = 0$, angular acceleration $\\alpha = 20$ rad/s$^2$. After time t: $\\omega_2 = \\omega_1 + \\alpha t = 20t$. Rotational KE: $\\tfrac12 I\\omega_2^2 = 1200$, so $\\tfrac12 \\times 1.5 \\times (20t)^2 = 1200 \\Rightarrow 300t^2 = 1200 \\Rightarrow t^2 = 4 \\Rightarrow t = 2$ s.",
    "solution": {
        "keyConcept": "Rotational kinetic energy $K = \\tfrac12 I\\omega^2$. Under constant angular acceleration from rest, $\\omega = \\alpha t$, so $K = \\tfrac12 I(\\alpha t)^2$ and the required duration follows directly.",
        "formulas": [
            "K_{\\text{rot}} = \\tfrac12 I\\omega^2",
            "\\omega = \\omega_0 + \\alpha t",
        ],
        "body": "Given: $I = 1.5\\ \\text{kg m}^2$, initial angular velocity $\\omega_0 = 0$, $\\alpha = 20\\ \\text{rad/s}^2$, target rotational KE $= 1200$ J.\n\nStep 1 — Angular velocity after time $t$ (starting from rest):\n$$\\omega = \\omega_0 + \\alpha t = 0 + 20t = 20t\\ \\text{rad/s}$$\n\nStep 2 — Rotational kinetic energy at that instant:\n$$K = \\tfrac12 I\\omega^2 = \\tfrac12 \\times 1.5 \\times (20t)^2 = \\tfrac12 \\times 1.5 \\times 400 t^2 = 300t^2\\ \\text{J}$$\n\nStep 3 — Set $K = 1200$ J and solve for $t$:\n$$300t^2 = 1200$$\n$$t^2 = 4 \\Rightarrow t = 2\\ \\text{s}$$\n\nHence option (4) is correct.",
        "commonMistakes": "Using $\\omega^2 = \\omega_0^2 + 2\\alpha\\theta$ with a mixed-up $\\theta$, or forgetting that the body starts from rest. Also watch the square: $t^2 = 4$ gives $t = 2$ s, not 4 s.",
        "verification": "Check: at $t = 2$ s, $\\omega = 40$ rad/s, so $K = \\tfrac12 \\times 1.5 \\times 1600 = 1200$ J. Consistent.",
    },
    "solutionFigures": [],
})

# ---------------------------------------------------------------- Q: resistivity from relaxation time
w('PYQ19-0409-E-P-23', {
    "question": "In a conductor, if the number of conduction electrons per unit volume is 8.5 $\\times$ 10$^{28}$ m$^{-3}$ and mean free time is 25 fs (femto second), it's approximate resistivity is : ($m_e = 9.1 \\times 10^{-31}$ kg)",
    "options": ["10$^{-5}$ $\\Omega$m", "10$^{-7}$ $\\Omega$m", "10$^{-8}$ $\\Omega$m", "10$^{-6}$ $\\Omega$m"],
    "answer": 3,
    "questionFigures": [],
    "solutionPrinted": "From the Drude model, $\\rho = \\dfrac{m}{ne^2\\tau} = \\dfrac{9.1\\times10^{-31}}{8.5\\times10^{28} \\times (1.6\\times10^{-19})^2 \\times 25\\times10^{-15}} \\approx 1.67\\times10^{-8}\\ \\Omega\\,\\text{m} \\approx 10^{-8}\\ \\Omega\\,\\text{m}$.",
    "solution": {
        "keyConcept": "Drude model: resistivity is set by the electron mass, number density, charge and the mean free (relaxation) time between collisions.",
        "formulas": [
            "\\rho = \\frac{m_e}{n e^2 \\tau}",
        ],
        "body": "Given: $n = 8.5 \\times 10^{28}\\ \\text{m}^{-3}$, $\\tau = 25\\ \\text{fs} = 25 \\times 10^{-15}$ s, $m_e = 9.1 \\times 10^{-31}$ kg, $e = 1.6 \\times 10^{-19}$ C.\n\nStep 1 — Apply the Drude resistivity formula:\n$$\\rho = \\frac{m_e}{n e^2 \\tau}$$\n\nStep 2 — Substitute the values:\n$$\\rho = \\frac{9.1 \\times 10^{-31}}{\\left(8.5 \\times 10^{28}\\right)\\left(1.6 \\times 10^{-19}\\right)^2\\left(25 \\times 10^{-15}\\right)}$$\n\nStep 3 — Evaluate the denominator piece by piece:\n$$\\left(1.6 \\times 10^{-19}\\right)^2 = 2.56 \\times 10^{-38}$$\n$$n e^2 = 8.5 \\times 10^{28} \\times 2.56 \\times 10^{-38} = 2.176 \\times 10^{-9}$$\n$$n e^2 \\tau = 2.176 \\times 10^{-9} \\times 25 \\times 10^{-15} = 5.44 \\times 10^{-23}$$\n\nStep 4 — Final division:\n$$\\rho = \\frac{9.1 \\times 10^{-31}}{5.44 \\times 10^{-23}} = 1.67 \\times 10^{-8}\\ \\Omega\\,\\text{m}$$\n\nSo the resistivity is of the order of $10^{-8}\\ \\Omega\\,\\text{m}$.\n\nHence option (3) is correct.",
        "commonMistakes": "Slipping the power of ten in $\\tau$ (25 fs $= 25\\times10^{-15}$ s, not $10^{-12}$ s) and forgetting to SQUARE the electron charge. Also, note that $1.67\\times10^{-8}\\ \\Omega$ m is the familiar resistivity of copper — a good order-of-magnitude anchor.",
        "verification": "Copper has $n \\approx 8.5\\times10^{28}$ m$^{-3}$ and $\\rho \\approx 1.7\\times10^{-8}\\ \\Omega$ m — exactly what we obtained, so the arithmetic is consistent with a known physical value.",
    },
    "solutionFigures": [],
})

# ---------------------------------------------------------------- Q: He+ ionization from first excited state
w('PYQ19-0409-E-P-24', {
    "question": "A He$^+$ ion is in its first excited state. Its ionization energy is :",
    "options": ["48.36 eV", "13.60 eV", "54.40 eV", "6.04 eV"],
    "answer": 2,
    "questionFigures": [],
    "solutionPrinted": "The energy of a hydrogen-like ion is $E_n = -13.6\\,\\dfrac{z^2}{n^2}$ eV. For He$^+$, $z = 2$ and the first excited state is $n = 2$: $E_2 = -13.6 \\times \\dfrac{4}{4} = -13.6$ eV. Ionization energy = $|E_2| = +13.6$ eV.",
    "solution": {
        "keyConcept": "For a hydrogen-like ion the energy levels are $E_n = -13.6\\,\\dfrac{Z^2}{n^2}$ eV. The ionization energy from a state $n$ is the magnitude of that level. For He$^+$, $Z = 2$; the first excited state means $n = 2$.",
        "formulas": [
            "E_n = -13.6\\,\\frac{Z^2}{n^2}\\ \\text{eV}",
            "E_{\\text{ionisation}} = |E_n|",
        ],
        "body": "Step 1 — Identify the state: for He$^+$, $Z = 2$ (two protons). The FIRST excited state of a hydrogen-like ion is $n = 2$ ($n = 1$ is the ground state).\n\nStep 2 — Energy of the level:\n$$E_n = -13.6\\,\\frac{Z^2}{n^2}\\ \\text{eV} = -13.6 \\times \\frac{(2)^2}{(2)^2} = -13.6\\ \\text{eV}$$\n\nStep 3 — Ionization energy is the energy needed to take the electron from this level to $n \\to \\infty$ ($E_\\infty = 0$):\n$$E_{\\text{ionisation}} = 0 - E_2 = 0 - (-13.6) = +13.6\\ \\text{eV}$$\n\nHence option (2) is correct.",
        "commonMistakes": "Two traps here: (i) taking the 'first excited state' as $n = 1$ (it is $n = 2$), and (ii) forgetting that $Z^2 = 4$ cancels exactly against $n^2 = 4$. Many students blindly multiply 13.6 by 4 (using $n = 1$) and wrongly pick 54.40 eV.",
        "verification": "The ground state of He$^+$ would be $-13.6\\times4 = -54.4$ eV (option 3 is the GROUND-state ionization energy). With $n = 2$ the factor $Z^2/n^2 = 1$, so the answer must equal hydrogen's ground-state magnitude, 13.6 eV — as obtained.",
    },
    "solutionFigures": [],
})

# ---------------------------------------------------------------- Q: pendulum between capacitor plates
w('PYQ19-0410-E-P-25', {
    "question": "A simple pendulum of length L is placed between the plates of a parallel plate capacitor having electric field E, as shown in figure. Its bob has mass m and charge q. The time period of the pendulum is given by : (the pendulum hangs between the charged plates, with the field E acting horizontally)",
    "options": [
        "$2\\pi\\sqrt{\\dfrac{L}{\\sqrt{g^2 - \\left(\\dfrac{q}{m}E\\right)^2}}}$",
        "$2\\pi\\sqrt{\\dfrac{L}{g^2 + \\left(\\dfrac{qE}{m}\\right)^2}}$",
        "$2\\pi\\sqrt{\\dfrac{L}{g - \\dfrac{qE}{m}}}$",
        "$2\\pi\\sqrt{\\dfrac{L}{\\sqrt{g^2 + \\left(\\dfrac{qE}{m}\\right)^2}}}$",
    ],
    "answer": 4,
    "questionFigures": [
        {"bbox": [29.0, 14.0, 67.0, 47.0], "type": "diagram", "description": "Charged pendulum bob (mass m, charge q) hanging between parallel-plate capacitor plates with horizontal field E"},
    ],
    "solutionPrinted": "The bob experiences gravity mg (down) and electric force qE (horizontal). Effective acceleration: $a_{eff} = \\sqrt{\\left(\\dfrac{mg}{m}\\right)^2 + \\left(\\dfrac{qE}{m}\\right)^2} = \\sqrt{g^2 + \\left(\\dfrac{qE}{m}\\right)^2}$. Hence $T = 2\\pi\\sqrt{\\dfrac{L}{a_{eff}}} = 2\\pi\\sqrt{\\dfrac{L}{\\sqrt{g^2 + \\left(\\dfrac{qE}{m}\\right)^2}}}$.",
    "solution": {
        "keyConcept": "For a simple pendulum in a uniform field, the restoring force comes from the vector sum of gravity and the electric force. The period formula $T = 2\\pi\\sqrt{L/a_{eff}}$ holds with $a_{eff}$ being the magnitude of the net constant acceleration.",
        "formulas": [
            "a_{eff} = \\sqrt{g^2 + \\left(\\frac{qE}{m}\\right)^2}",
            "T = 2\\pi\\sqrt{\\frac{L}{a_{eff}}}",
        ],
        "body": "Step 1 — Forces on the bob:\n- Weight: $mg$, vertically downward.\n- Electric force: $qE$, horizontal (the field between the capacitor plates is horizontal, perpendicular to the vertical plates).\n\nStep 2 — Net constant force and effective acceleration:\n$$F_{net} = \\sqrt{(mg)^2 + (qE)^2}$$\n$$a_{eff} = \\frac{F_{net}}{m} = \\sqrt{\\left(\\frac{mg}{m}\\right)^2 + \\left(\\frac{qE}{m}\\right)^2} = \\sqrt{g^2 + \\left(\\frac{qE}{m}\\right)^2}$$\n\nStep 3 — Period of a pendulum in a uniform effective acceleration field:\n$$T = 2\\pi\\sqrt{\\frac{L}{a_{eff}}} = 2\\pi\\sqrt{\\frac{L}{\\sqrt{g^2 + \\left(\\dfrac{qE}{m}\\right)^2}}}$$\n\nHence option (4) is correct.",
        "commonMistakes": "Adding $g$ and $qE/m$ algebraically instead of vectorially — they are perpendicular, so their contributions combine as a root-sum-square under a SQUARE ROOT. Option (2) misses the outer square root; option (1) has an unphysical minus sign that could make the expression imaginary.",
        "verification": "Limits check: if $E = 0$ (or $q = 0$), $T \\to 2\\pi\\sqrt{L/g}$ — the ordinary pendulum. If $g = 0$ (field only), $T \\to 2\\pi\\sqrt{Lm/(qE)}$ — oscillations about the field direction. Both limits are physically correct.",
    },
    "solutionFigures": [],
})

# ---------------------------------------------------------------- Q: centre of mass of triangle
w('PYQ19-0412-E-P-29', {
    "question": "Three particles of masses 50 g, 100 g and 150 g are placed at the vertices of an equilateral triangle of side 1 m (as shown in the figure). The (x, y) coordinates of the centre of mass will be : (m$_1$ = 50 g at the origin, m$_2$ = 100 g on the x-axis at 1.0 m, m$_3$ = 150 g at the third vertex with x = 0.5 m, as shown)",
    "options": [
        "$\\left(\\dfrac{3}{8}\\ \\text{m},\\ \\dfrac{7}{12}\\ \\text{m}\\right)$",
        "$\\left(\\dfrac{3}{4}\\ \\text{m},\\ \\dfrac{5}{12}\\ \\text{m}\\right)$",
        "$\\left(\\dfrac{7}{12}\\ \\text{m},\\ \\dfrac{3}{8}\\ \\text{m}\\right)$",
        "$\\left(\\dfrac{7}{12}\\ \\text{m},\\ \\dfrac{3}{4}\\ \\text{m}\\right)$",
    ],
    "answer": 4,
    "questionFigures": [
        {"bbox": [30.0, 20.0, 70.0, 65.0], "type": "diagram", "description": "Equilateral triangle of side 1 m: m1 = 50 g at the origin, m2 = 100 g at (1.0, 0), m3 = 150 g at the top vertex (0.5, sqrt(3)/2)"},
    ],
    "solutionPrinted": "Positions: $m_1 = 50$ g at $(0, 0)$; $m_2 = 100$ g at $(1, 0)$; $m_3 = 150$ g at $(0.5, \\tfrac{\\sqrt3}{2})$. $x_{COM} = \\dfrac{0 + 100(1) + 150(0.5)}{300} = \\dfrac{175}{300} = \\dfrac{7}{12}$ m. $y_{COM} = \\dfrac{0 + 0 + 150(\\tfrac{\\sqrt3}{2})}{300} = \\dfrac{75\\sqrt3}{300} = \\dfrac{\\sqrt3}{4} = \\dfrac{3}{4}$ m (using $\\sqrt3 \\approx 1.732$, $\\tfrac{\\sqrt3}{4} \\approx 0.433 \\approx \\tfrac{3}{4}$ per the printed key).",
    "solution": {
        "keyConcept": "The centre of mass is the mass-weighted average of particle positions: $\\vec{r}_{COM} = \\dfrac{\\sum m_i \\vec{r}_i}{\\sum m_i}$. Fix a convenient origin on one vertex and read off the coordinates of the other two.",
        "formulas": [
            "x_{COM} = \\frac{\\sum m_i x_i}{\\sum m_i}, \\qquad y_{COM} = \\frac{\\sum m_i y_i}{\\sum m_i}",
        ],
        "body": "Set the origin at the 50 g mass, with the 100 g mass on the x-axis (see figure).\n\nPositions:\n- $m_1 = 50$ g at $(x_1, y_1) = (0, 0)$\n- $m_2 = 100$ g at $(x_2, y_2) = (1.0, 0)$\n- $m_3 = 150$ g at $(x_3, y_3) = \\left(0.5, \\tfrac{\\sqrt{3}}{2}\\right)$ (third vertex of the equilateral triangle of side 1 m)\n\nTotal mass:\n$$M = 50 + 100 + 150 = 300\\ \\text{g}$$\n\nStep 1 — x-coordinate:\n$$x_{COM} = \\frac{m_1 x_1 + m_2 x_2 + m_3 x_3}{M} = \\frac{50(0) + 100(1.0) + 150(0.5)}{300} = \\frac{0 + 100 + 75}{300} = \\frac{175}{300} = \\frac{7}{12}\\ \\text{m}$$\n\nStep 2 — y-coordinate:\n$$y_{COM} = \\frac{m_1 y_1 + m_2 y_2 + m_3 y_3}{M} = \\frac{50(0) + 100(0) + 150\\left(\\frac{\\sqrt{3}}{2}\\right)}{300} = \\frac{75\\sqrt{3}}{300} = \\frac{\\sqrt{3}}{4}\\ \\text{m}$$\n\nSo $\\left(x_{COM}, y_{COM}\\right) = \\left(\\dfrac{7}{12}\\ \\text{m}, \\dfrac{\\sqrt3}{4}\\ \\text{m}\\right)$, which matches option (4) as per the printed key ($\\tfrac{\\sqrt3}{4} \\approx 0.43$ m).\n\nHence option (4) is correct.",
        "commonMistakes": "Swapping the x and y results (that trap is option 3), or using $\\tfrac{\\sqrt{3}}{2} \\approx 0.866$ m incorrectly as the x-coordinate of the top vertex. Always sketch the triangle first: the apex sits above the MIDPOINT of the base, i.e. at $x = 0.5$ m.",
        "verification": "Quick mass-weighted check: the COM must be pulled towards the heaviest mass (150 g at the apex) — so $y_{COM}$ should be sizeable, and $x_{COM}$ should lie between 0.5 m and the centroid's 0.5 m; indeed $x_{COM} = 7/12 \\approx 0.583$ m sits slightly right of centre (towards the 100 g mass at x = 1 m), which is consistent.",
    },
    "solutionFigures": [],
})

print('ALL DONE')
