#!/usr/bin/env python3
"""Stage 4: classify corpus questions into taxonomy chapters (keyword based).

Writes chapterKey into each corpus record. Unmatched -> <subject>:miscellaneous.
"""
import json, os, re

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "questions", "pyq2026")

CHAPTER_KEYWORDS = {
    "physics:units-and-measurements": ["dimension", "vernier", "screw gauge", "significant", "least count", "percentage error"],
    "physics:kinematics": ["projectile", "velocity of the particle", "acceleration of the particle", "relative velocity", "motion of", "speed of the", "displacement", "ball is thrown", "dropped from", "train is moving"],
    "physics:laws-of-motion": ["friction", "coefficient of", "tension in", "inclined plane", "block of mass", "newton", "pulley", "normal reaction"],
    "physics:work-energy-power": ["work done", "kinetic energy", "potential energy", "power of", "conservation of energy", "work-energy"],
    "physics:rotational-motion": ["moment of inertia", "angular", "torque", "rotat", "centre of mass", "radius of gyration", "rolling"],
    "physics:gravitation": ["gravitat", "satellite", "orbit of radius", "escape velocity", "planet", "g on the surface"],
    "physics:properties-of-solids-and-liquids": ["young's modulus", "bulk modulus", "surface tension", "viscosity", "elastic", "stress", "strain", "capillary", " Bernoulli", "Reynolds", "excess pressure"],
    "physics:thermodynamics": ["carnot", "adiabatic", "isothermal", "isobaric", "isochoric", "heat engine", "efficiency of the engine", "internal energy", "entropy", "first law", "refrigerator", "latent heat", "calorimetry", "thermal expansion", "thermal conductivity", "Kcal", "heat required"],
    "physics:kinetic-theory": ["rms speed", "root mean square", "mean free path", "degrees of freedom", "monoatomic", "diatomic", "specific heat of", "ideal gas", "average kinetic energy"],
    "physics:oscillations": ["simple harmonic", "SHM", "oscillat", "pendulum", "spring constant", "time period of", "amplitude of"],
    "physics:waves": ["wave", "frequency of the", "wavelength", "resonance", "organ pipe", "Doppler", "beat", "sound", "standing wave", "harmonic"],
    "physics:electrostatics": ["charge", "electric field", "electric potential", "capacitor", "capacitance", "dielectric", "coulomb", "dipole", "flux", "equipotential", "Gauss"],
    "physics:current-electricity": ["resistance", "resistivity", "current of", "ohm", "potentiometer", "galvanometer", " Wheatstone", "meter bridge", "emf", "internal resistance", "drift", "mobility"],
    "physics:magnetic-effects-of-current": ["magnetic field", "magnetic moment", "Biot", "solenoid", "toroid", "ampere", "cyclotron", "moving coil", "current carrying", "magnetic force", "galvanometer"],
    "physics:electromagnetic-induction": ["induced emf", "inductance", "mutual inductance", "self inductance", "Lenz", "transformer", "alternating", "reactance", "impedance", "LCR", "power factor", "quality factor", "eddy"],
    "physics:electromagnetic-waves": ["electromagnetic wave", "displacement current", "EM wave", "intensity of the wave"],
    "physics:wave-optics": ["interference", "diffraction", "polariz", "fringe", "Young's double", "Brewster", "Malus", "coherent", "slit"],
    "physics:ray-optics": ["lens", "mirror", "refraction", "refractive index", "interference", "diffraction", "polariz", "fringe", "Young's double", "prism", "total internal", "focal length", "magnification", "optical"],
    "physics:dual-nature-of-matter": ["photoelectric", "work function", "de Broglie", "photon", "stopping potential", "threshold frequency", "electron volt"],
    "physics:atoms-and-nuclei": ["Bohr", "hydrogen atom", "nucleus", "radioactive", "half life", "half-life", "binding energy", "fission", "fusion", "alpha particle", "beta decay", "isotope", "atomic number", "Rydberg", "Balmer", "Lyman", "Paschen"],
    "physics:electronic-devices": ["diode", "transistor", "semiconductor", "p-n junction", "logic gate", "amplifier", "rectifier", "LED", "photodiode", "zener", "LED"],
    "physics:electronic-devices": ["modulation", "carrier", "antenna", "bandwidth", "line of sight", "amplitude modulated"],
    "physics:experimental-skills": ["screw gauge", "vernier", "meter scale", "experiment", "measured value", "reading of"],
}

CHEM_KEYWORDS = {
    "chemistry:some-basic-concepts": ["mole", "molar mass", "molarity", "molality", "stoichiometry", "empirical", "percentage", "limiting reagent"],
    "chemistry:atomic-structure": ["quantum number", "orbital", "Rydberg", "Balmer", "Lyman", "Paschen", "isotope", "electron configuration", "aufbau", "Hund", "Heisenberg", "de Broglie", "atomic structure", "subshell", "shell"],
    "chemistry:chemical-bonding": ["bond order", "hybrid", "VSEPR", "dipole moment", "molecular orbital", "lattice", "hydrogen bond", "covalent", "ionic bond", "Lewis", "resonance", "geometry of", "dipole"],
    "chemistry:thermodynamics": ["enthalpy", "entropy", "Gibbs", "spontaneous", "Hess", "internal energy", "thermodynamic"],
    "chemistry:solutions": ["colligative", "osmotic pressure", "Raoult", "Henry", "elevation of boiling", "depression of freezing", "molality", "solubility of", "vapour pressure"],
    "chemistry:equilibrium": ["equilibrium constant", "Le Chatelier", "pH", "buffer", "Ka", "Kb", "Ksp", "solubility product", "degree of dissociation", "ionization"],
    "chemistry:electrochemistry": ["oxidation state", "electrolysis", "Faraday", "cell potential", "EMF", "Nernst", "galvanic", "anode", "cathode", "electrochemical", "conductivity", "Kohlrausch"],
    "chemistry:chemical-kinetics": ["rate constant", "rate of reaction", "order of reaction", "activation energy", "Arrhenius", "half life", "half-life", "first order"],
    "chemistry:periodic-table": ["periodic table", "ionization enthalpy", "electronegativity", "atomic radius", "electron gain", "periodicity", "oxidation state of"],
    "chemistry:p-block-elements": ["group 13", "group 14", "group 15", "group 16", "group 17", "group 18", "boron", "carbon family", "nitrogen family", "oxygen family", "halogen", "noble gas", "inert pair", "interhalogen", "BF3", "SiO2"],
    "chemistry:d-and-f-block-elements": ["transition", "lanthanoid", "actinoid", "d-block", "f-block", "lanthanide", "actinide", "3d series", "KMnO4", "K2Cr2O7"],
    "chemistry:coordination-compounds": ["coordination", "ligand", "isomer of the complex", "crystal field", "CFSE", "magnetic moment of", "spectrochemical", "Werner", "EDTA", "en ", "IUPAC name of the complex"],
    "chemistry:salt-analysis": ["Carius", "Duma", "Kjeldahl", "chromatography", "distillation", "crystallisation", "Lassaigne", "estimation of"],
    "chemistry:basic-principles-of-organic-chemistry": ["IUPAC", "isomer", "nomenclature", "inductive effect", "hyperconjug", "electromeric", "carbocation", "chiral", "stereoisomer", "tautomer", "functional group", "homologous"],
    "chemistry:hydrocarbons": ["alkane", "alkene", "alkyne", "aromatic", "Friedel", "benzene", "Markovnikov", " ozonolysis", "Wurtz", "hydrocarbon", "CrO3", "alkyl"],
    "chemistry:haloalkanes": ["haloalkane", "haloarene", "SN1", "SN2", "Grignard", "alkyl halide", "aryl halide", "chloroform", "DDT"],
    "chemistry:alcohols-phenols-ethers": ["alcohol", "phenol", "ether", "Lucas", "dehydration", "esterification", "Kolbe", "Reimer", "Williamson"],
    "chemistry:aldehydes-ketones": ["aldehyde", "ketone", "carboxylic", "Tollens", "Fehling", "Cannizzaro", "aldol", "acetal", "Hemiacetal", "acetyl", "COOH", "acidity of"],
    "chemistry:amines": ["amine", "diazonium", "Hoffmann", "Gabriel", "carbylamine", "aniline", "nitrite", "basic strength of"],
    "chemistry:biomolecules": ["glucose", "protein", "amino acid", "vitamin", "nucleic", "RNA", "DNA", "polysaccharide", "cellulose", "starch", "enzyme", "peptide", "glycosidic"],
    "chemistry:polymers": ["polymer", "polymerization", "monomer", "nylon", "teflon", "bakelite", "copolymer", "polyester", "rubber"],
    "chemistry:chemistry-in-everyday-life": ["drug", "antibiotic", "analgesic", "antacid", "detergent", "fertilizer", "food preservative", "artificial sweetener"],
    "chemistry:salt-analysis": ["group reagent", "flame", "borax", "test for", "detect", "precipitate"],
    "chemistry:salt-analysis": ["metallurgy", "ore", "extraction", "froth", "roasting", "smelting", "leaching", "bauxite", "copper pyrites"],
}

MATH_KEYWORDS = {
    "mathematics:sets-relations-functions": ["set ", "relation", "function", "domain of", "one-one", "onto", "injective", "bijection", "reflexive", "symmetric", "transitive", "subset"],
    "mathematics:complex-numbers": ["complex number", "argand", "i^", "modulus of z", "conjugate", "quadratic", "roots of the equation", "discriminant", "cube root of unity"],
    "mathematics:matrices-determinants": ["matrix", "determinant", "adjoint", "inverse of", "singular", "skew-symmetric", "system of equations", "consistent"],
    "mathematics:permutations-combinations": ["permutation", "combination", "arrang", "ways can", "number of ways", "committee", "words can be formed", "distinct"],
    "mathematics:binomial-theorem": ["binomial", "coefficient of", "expansion of", "term in the expansion"],
    "mathematics:sequences-series": ["arithmetic progression", "A.P", "geometric progression", "G.P", "harmonic mean", "sum of the first", "common difference", "series"],
    "mathematics:limits-continuity-differentiability": ["limit", "continuity", "differentiab", "greatest integer", "L'Hospital", "left hand", "right hand", "[x]"],
    "mathematics:application-of-derivatives": ["increasing", "decreasing", "maxima", "minima", "tangent", "normal to the curve", "rate of change", "approximat"],
    "mathematics:integral-calculus": ["integral", "integrate", "antiderivative", "area bounded", "area of the region", "definite integral"],
    "mathematics:differential-equations": ["differential equation", "dy/dx", "solution of the equation", "integrating factor", "homogeneous"],
    "mathematics:coordinate-geometry": ["line ", "slope", "intercept", "collinear", "distance between the lines", "concurrent", "equation of the line"],
    "mathematics:conic-sections": ["parabola", "ellipse", "hyperbola", "latus rectum", "eccentricity", "focus of", "directrix", "conic", "foci"],
    "mathematics:three-dimensional-geometry": ["3-D", "three dimensional", "direction ratios", "direction cosines", "skew lines", "coplanar"],
    "mathematics:vectors": ["vector", "dot product", "cross product", "scalar triple", "unit vector", "projection of"],
    "mathematics:statistics": ["mean", "variance", "standard deviation", "median", "mode", "mean deviation"],
    "mathematics:probability": ["probability", "random variable", "binomial distribution", "Bernoulli", "mutually exclusive", "odds"],
    "mathematics:trigonometry": ["sin", "cos", "tan", "cosec", "sec", "cot", "angle of", "inverse trigonometric", "identity"],
    "mathematics:mathematical-reasoning": ["tautology", "contradiction", "logically equivalent", "truth table", "statement", "negation", "Boolean"],
}

MISC = {
    "physics": "physics:miscellaneous",
    "chemistry": "chemistry:miscellaneous",
    "mathematics": "mathematics:miscellaneous",
}

def classify(subject, text):
    t = text.lower()
    kws = {"physics": CHAPTER_KEYWORDS, "chemistry": CHEM_KEYWORDS, "mathematics": MATH_KEYWORDS}.get(subject, {})
    best, best_hits = None, 0
    for key, klist in kws.items():
        hits = sum(1 for k in klist if k.lower() in t)
        if hits > best_hits:
            best, best_hits = key, hits
    return best if best_hits >= 1 else MISC.get(subject)


def main():
    total, classified, misc = 0, 0, 0
    for year in [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]:
        path = os.path.join(OUT_DIR, f"{year}.json")
        data = json.load(open(path))
        for q in data:
            total += 1
            key = classify(q["subject"], q["text"] + " " + (q["solution"]["body"] or "")[:600])
            if key is None:
                key = MISC.get(q["subject"])
            if "miscellaneous" in key:
                misc += 1
            else:
                classified += 1
            q["chapterKey"] = key
        json.dump(data, open(path, "w"), ensure_ascii=False, indent=1)
    print(f"classified {classified}/{total} into real chapters, {misc} -> miscellaneous")


if __name__ == "__main__":
    main()
