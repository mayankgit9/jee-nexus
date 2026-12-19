// Canonical chapter/subtopic counts generated from data/questions/pyq*.json
// (13,950 canonical PYQs). Static because a 13,950-id IN groupBy blows the
// Workers free-plan CPU budget mid-response. Regenerate when the bank changes.
export const CANONICAL_CHAPTER_COUNTS: Record<string, number> = {
 "chemistry:alcohols-phenols-ethers": 152,
 "chemistry:aldehydes-ketones": 249,
 "chemistry:amines": 214,
 "chemistry:atomic-structure": 174,
 "chemistry:basic-principles-of-organic-chemistry": 382,
 "chemistry:biomolecules": 173,
 "chemistry:chemical-bonding": 222,
 "chemistry:chemical-kinetics": 178,
 "chemistry:chemistry-in-everyday-life": 158,
 "chemistry:coordination-compounds": 308,
 "chemistry:d-and-f-block-elements": 196,
 "chemistry:electrochemistry": 176,
 "chemistry:equilibrium": 199,
 "chemistry:haloalkanes": 154,
 "chemistry:hydrocarbons": 152,
 "chemistry:p-block-elements": 201,
 "chemistry:periodic-table": 219,
 "chemistry:polymers": 61,
 "chemistry:redox-reactions": 77,
 "chemistry:s-block-elements": 99,
 "chemistry:salt-analysis": 159,
 "chemistry:solutions": 263,
 "chemistry:some-basic-concepts": 208,
 "chemistry:states-of-matter": 95,
 "chemistry:thermodynamics": 181,
 "mathematics:application-of-derivatives": 180,
 "mathematics:binomial-theorem": 217,
 "mathematics:circles": 151,
 "mathematics:complex-numbers": 338,
 "mathematics:conic-sections": 309,
 "mathematics:coordinate-geometry": 142,
 "mathematics:differential-equations": 229,
 "mathematics:integral-calculus": 507,
 "mathematics:limits-continuity-differentiability": 290,
 "mathematics:mathematical-reasoning": 103,
 "mathematics:matrices-determinants": 330,
 "mathematics:permutations-combinations": 190,
 "mathematics:probability": 198,
 "mathematics:sequences-series": 270,
 "mathematics:sets-relations-functions": 261,
 "mathematics:statistics": 121,
 "mathematics:three-dimensional-geometry": 332,
 "mathematics:trigonometry": 251,
 "mathematics:vectors": 231,
 "physics:atoms-and-nuclei": 235,
 "physics:current-electricity": 306,
 "physics:dual-nature-of-matter": 176,
 "physics:electromagnetic-induction": 284,
 "physics:electromagnetic-waves": 152,
 "physics:electronic-devices": 283,
 "physics:electrostatics": 377,
 "physics:gravitation": 172,
 "physics:kinematics": 234,
 "physics:kinetic-theory": 140,
 "physics:laws-of-motion": 295,
 "physics:magnetic-effects-of-current": 262,
 "physics:oscillations": 132,
 "physics:properties-of-solids-and-liquids": 348,
 "physics:ray-optics": 227,
 "physics:rotational-motion": 226,
 "physics:thermodynamics": 174,
 "physics:units-and-measurements": 232,
 "physics:wave-optics": 152,
 "physics:waves": 123,
 "physics:work-energy-power": 120
}
export const CANONICAL_SUBTOPIC_COUNTS: Record<string, { name: string; questionCount: number }[]> = {
 "chemistry:alcohols-phenols-ethers": [
  {
   "name": "Properties Preparation and Uses of Phenols",
   "questionCount": 72
  },
  {
   "name": "Properties Preparation and Uses of Alcohols",
   "questionCount": 50
  },
  {
   "name": "Properties Preparation and Uses of Ethers",
   "questionCount": 22
  },
  {
   "name": "Alcohols, Phenols & Ethers",
   "questionCount": 8
  }
 ],
 "chemistry:aldehydes-ketones": [
  {
   "name": "Chemical Reactions for Aldehydes and Ketones",
   "questionCount": 109
  },
  {
   "name": "Preparation Properties and Uses of Carboxylic Acids",
   "questionCount": 64
  },
  {
   "name": "Tests for Aldehyde and Ketones",
   "questionCount": 29
  },
  {
   "name": "Preparation Methods for Both Aldehydes and Ketones",
   "questionCount": 16
  },
  {
   "name": "Reactions Involving Aldehydes",
   "questionCount": 14
  },
  {
   "name": "Method of Preparation for Aldehydes",
   "questionCount": 10
  },
  {
   "name": "Aldehydes, Ketones & Acids",
   "questionCount": 7
  }
 ],
 "chemistry:amines": [
  {
   "name": "Aromatic Amines",
   "questionCount": 73
  },
  {
   "name": "Diazonium Salts and Other Nitrogen Containing Compounds",
   "questionCount": 73
  },
  {
   "name": "Aliphatic Amines",
   "questionCount": 63
  },
  {
   "name": "Amines",
   "questionCount": 5
  }
 ],
 "chemistry:atomic-structure": [
  {
   "name": "Quantum Numbers and Orbitals",
   "questionCount": 39
  },
  {
   "name": "Photoelectric Effect",
   "questionCount": 27
  },
  {
   "name": "Bohrs Model for Hydrogen Atom",
   "questionCount": 26
  },
  {
   "name": "Hydrogen Spectrum",
   "questionCount": 21
  },
  {
   "name": "Quantum Mechanical Model of Atom",
   "questionCount": 18
  },
  {
   "name": "Electronic Configuration and Nodes",
   "questionCount": 17
  },
  {
   "name": "De Broglie Hypothesis",
   "questionCount": 11
  },
  {
   "name": "Structure of Atom",
   "questionCount": 8
  },
  {
   "name": "Heisenberg Uncertainty Principle",
   "questionCount": 6
  },
  {
   "name": "Hydrogen",
   "questionCount": 1
  }
 ],
 "chemistry:basic-principles-of-organic-chemistry": [
  {
   "name": "Detection of Extra Elements and Functional Groups",
   "questionCount": 78
  },
  {
   "name": "Isomerism",
   "questionCount": 57
  },
  {
   "name": "Purification of Organic Compounds",
   "questionCount": 53
  },
  {
   "name": "Electron Displacement Effect",
   "questionCount": 36
  },
  {
   "name": "Iupac Nomenclature",
   "questionCount": 35
  },
  {
   "name": "Acid and Base Strength",
   "questionCount": 27
  },
  {
   "name": "Aromaticity",
   "questionCount": 25
  },
  {
   "name": "Stability of Intermediate",
   "questionCount": 23
  },
  {
   "name": "Chemistry Involved in the Preparation of Organic and Inorganic Compounds",
   "questionCount": 19
  },
  {
   "name": "Chemistry Involved in Titrimetric Experiments",
   "questionCount": 11
  },
  {
   "name": "Organic Basics (GOC)",
   "questionCount": 6
  },
  {
   "name": "Purification & Characterisation",
   "questionCount": 6
  },
  {
   "name": "Experiments Involving Physical Chemistry",
   "questionCount": 4
  },
  {
   "name": "Qualitative Salt Analysis",
   "questionCount": 1
  },
  {
   "name": "Purification and Characterisation of Organic Compounds",
   "questionCount": 1
  }
 ],
 "chemistry:biomolecules": [
  {
   "name": "Carbohydrates",
   "questionCount": 73
  },
  {
   "name": "Proteins and Enzymes",
   "questionCount": 66
  },
  {
   "name": "Vitamins and Nucleic Acids",
   "questionCount": 30
  },
  {
   "name": "Biomolecules",
   "questionCount": 4
  }
 ],
 "chemistry:chemical-bonding": [
  {
   "name": "Hybridization and Vsepr Theory",
   "questionCount": 94
  },
  {
   "name": "Molecular Orbital Theory",
   "questionCount": 51
  },
  {
   "name": "Dipole Moment",
   "questionCount": 18
  },
  {
   "name": "Hydrogen Bonding",
   "questionCount": 13
  },
  {
   "name": "Bond Parameters",
   "questionCount": 13
  },
  {
   "name": "Lewis Theory",
   "questionCount": 10
  },
  {
   "name": "Covalent and Co Ordinate Bond",
   "questionCount": 5
  },
  {
   "name": "Ionic Bond",
   "questionCount": 5
  },
  {
   "name": "Chemical Bonding",
   "questionCount": 5
  },
  {
   "name": "Van Der Walls Forces",
   "questionCount": 3
  },
  {
   "name": "Resonance",
   "questionCount": 3
  },
  {
   "name": "Back Bonding",
   "questionCount": 1
  },
  {
   "name": "Valence Bond Theory",
   "questionCount": 1
  }
 ],
 "chemistry:chemical-kinetics": [
  {
   "name": "Integrated Rate Law Equations",
   "questionCount": 68
  },
  {
   "name": "Arrhenius Equation",
   "questionCount": 50
  },
  {
   "name": "Different Methods to Determine Order of Reaction",
   "questionCount": 22
  },
  {
   "name": "Rate of Reaction",
   "questionCount": 16
  },
  {
   "name": "Rate Laws and Rate Constant",
   "questionCount": 9
  },
  {
   "name": "Nuclear Chemistry",
   "questionCount": 7
  },
  {
   "name": "Chemical Kinetics",
   "questionCount": 5
  },
  {
   "name": "Parallel Reaction Consecutive Reactions Special Cases of First Order Reactions",
   "questionCount": 1
  }
 ],
 "chemistry:chemistry-in-everyday-life": [
  {
   "name": "Environmental Chemistry",
   "questionCount": 97
  },
  {
   "name": "Chemistry in Everyday Life",
   "questionCount": 60
  },
  {
   "name": "Environmental Pollution",
   "questionCount": 1
  }
 ],
 "chemistry:coordination-compounds": [
  {
   "name": "Crystal Field Theory Cft",
   "questionCount": 134
  },
  {
   "name": "Warners Theory and Valence Bond Theory",
   "questionCount": 61
  },
  {
   "name": "Isomerism of Coordination Compounds",
   "questionCount": 42
  },
  {
   "name": "Coordination Number",
   "questionCount": 24
  },
  {
   "name": "Application of Coordination Compound and Organometallic Compounds",
   "questionCount": 23
  },
  {
   "name": "Coordination Compounds",
   "questionCount": 10
  },
  {
   "name": "Ligands",
   "questionCount": 4
  },
  {
   "name": "Nomenclature of Coordination Compounds",
   "questionCount": 4
  },
  {
   "name": "General Intorduction of Complex Salts",
   "questionCount": 2
  },
  {
   "name": "Oxidation Number",
   "questionCount": 2
  },
  {
   "name": "Synergic Bonding",
   "questionCount": 1
  },
  {
   "name": "Primary and Secondary Valency",
   "questionCount": 1
  }
 ],
 "chemistry:d-and-f-block-elements": [
  {
   "name": "Properties of Transition Elements",
   "questionCount": 78
  },
  {
   "name": "Important Compounds of Transition Elements",
   "questionCount": 66
  },
  {
   "name": "Inner Transition Elements Lanthanoids and Actinoids",
   "questionCount": 45
  },
  {
   "name": "d- and f-Block",
   "questionCount": 7
  }
 ],
 "chemistry:electrochemistry": [
  {
   "name": "Electrochemical Series Cell and Their Emf",
   "questionCount": 89
  },
  {
   "name": "Conductance and Electrolysis",
   "questionCount": 60
  },
  {
   "name": "Batteries Fuel Cells and Corrosion",
   "questionCount": 12
  },
  {
   "name": "Faradays Law",
   "questionCount": 6
  },
  {
   "name": "Electrochemistry",
   "questionCount": 3
  },
  {
   "name": "Kohlrausch Law and Its Application",
   "questionCount": 3
  },
  {
   "name": "Nernst Equation and Its Application",
   "questionCount": 2
  },
  {
   "name": "Electrical Conductance",
   "questionCount": 1
  }
 ],
 "chemistry:equilibrium": [
  {
   "name": "Chemical Equilibrium Law of Mass Action and Equilibrium Constant",
   "questionCount": 82
  },
  {
   "name": "Ph Buffer and Indicators",
   "questionCount": 50
  },
  {
   "name": "Solubility Product and Common Ion Effect",
   "questionCount": 37
  },
  {
   "name": "Ostwalds Dilution Law and Concept of Acid and Base",
   "questionCount": 11
  },
  {
   "name": "Le Chateliers Principle and Factors Affecting Chemical Equilibrium",
   "questionCount": 9
  },
  {
   "name": "Salt Hydrolysis",
   "questionCount": 5
  },
  {
   "name": "Equilibrium",
   "questionCount": 5
  }
 ],
 "chemistry:haloalkanes": [
  {
   "name": "Haloalkanes",
   "questionCount": 105
  },
  {
   "name": "Haloarenes",
   "questionCount": 41
  },
  {
   "name": "Haloalkanes & Haloarenes",
   "questionCount": 3
  },
  {
   "name": "Some Important Polyhalogens Compounds",
   "questionCount": 3
  },
  {
   "name": "Substitution Reaction of Haloalkane",
   "questionCount": 1
  },
  {
   "name": "Elimination Reaction of Haloalkane",
   "questionCount": 1
  }
 ],
 "chemistry:hydrocarbons": [
  {
   "name": "Reaction of Alkenes",
   "questionCount": 63
  },
  {
   "name": "Reaction of Alkynes",
   "questionCount": 20
  },
  {
   "name": "Aromatic Hydrocarbons",
   "questionCount": 17
  },
  {
   "name": "Reaction of Alkanes",
   "questionCount": 17
  },
  {
   "name": "Properties and Preparation of Alkenes",
   "questionCount": 11
  },
  {
   "name": "Properties and Preparation of Alkynes",
   "questionCount": 8
  },
  {
   "name": "Hydrocarbons",
   "questionCount": 8
  },
  {
   "name": "Properties and Preparation of Alkanes",
   "questionCount": 8
  }
 ],
 "chemistry:p-block-elements": [
  {
   "name": "p-Block (15\u201318)",
   "questionCount": 64
  },
  {
   "name": "p-Block (13\u201314)",
   "questionCount": 32
  },
  {
   "name": "Group 15 Elements Nitrogen Family",
   "questionCount": 27
  },
  {
   "name": "Group 13 Elements Boron Family",
   "questionCount": 26
  },
  {
   "name": "Group 16 Elements Oxygen Family",
   "questionCount": 22
  },
  {
   "name": "Group 14 Elements Carbon Family",
   "questionCount": 16
  },
  {
   "name": "Group 17 Elements Halogen Family",
   "questionCount": 12
  },
  {
   "name": "Group 18 Elements Inert Or Noble Gases",
   "questionCount": 2
  }
 ],
 "chemistry:periodic-table": [
  {
   "name": "Hydrogen",
   "questionCount": 76
  },
  {
   "name": "Ionization Energy",
   "questionCount": 41
  },
  {
   "name": "Periodic Table and Its Features",
   "questionCount": 31
  },
  {
   "name": "Atomic and Ionic Radius",
   "questionCount": 22
  },
  {
   "name": "Electron Gain Enthalpy",
   "questionCount": 17
  },
  {
   "name": "Nature of Oxide",
   "questionCount": 16
  },
  {
   "name": "Electronegativity",
   "questionCount": 8
  },
  {
   "name": "Classification & Periodicity",
   "questionCount": 6
  },
  {
   "name": "Effective Nuclear Charge",
   "questionCount": 2
  }
 ],
 "chemistry:polymers": [
  {
   "name": "Polymers",
   "questionCount": 61
  }
 ],
 "chemistry:redox-reactions": [
  {
   "name": "Oxidation Number",
   "questionCount": 17
  },
  {
   "name": "Redox Titration",
   "questionCount": 17
  },
  {
   "name": "Types of Redox Reactions",
   "questionCount": 12
  },
  {
   "name": "Equivalence",
   "questionCount": 10
  },
  {
   "name": "Balancing of Redox Reactions",
   "questionCount": 9
  },
  {
   "name": "Oxidation and Reduction Reactions",
   "questionCount": 7
  },
  {
   "name": "Redox Reactions",
   "questionCount": 5
  }
 ],
 "chemistry:s-block-elements": [
  {
   "name": "s-Block",
   "questionCount": 97
  },
  {
   "name": "Compounds of Alkali Metals",
   "questionCount": 1
  },
  {
   "name": "Hydrides",
   "questionCount": 1
  }
 ],
 "chemistry:salt-analysis": [
  {
   "name": "Metallurgy",
   "questionCount": 97
  },
  {
   "name": "Systematic Analysis of Cations",
   "questionCount": 27
  },
  {
   "name": "Systematic Analysis of Anions",
   "questionCount": 13
  },
  {
   "name": "Flame and Charcoal Tests",
   "questionCount": 7
  },
  {
   "name": "Practical / Qualitative Analysis",
   "questionCount": 6
  },
  {
   "name": "Preliminary Tests",
   "questionCount": 6
  },
  {
   "name": "Chemical Principles",
   "questionCount": 3
  }
 ],
 "chemistry:solutions": [
  {
   "name": "Surface Chemistry",
   "questionCount": 99
  },
  {
   "name": "Abnormal Colligative Property and Vant Hoff Factor",
   "questionCount": 42
  },
  {
   "name": "Relative Lowering of Vapour Pressure and Roults Law",
   "questionCount": 37
  },
  {
   "name": "Depression in Freezing Point",
   "questionCount": 26
  },
  {
   "name": "Osmotic Pressure",
   "questionCount": 22
  },
  {
   "name": "Elevation in Boiling Point",
   "questionCount": 19
  },
  {
   "name": "Henrys Law",
   "questionCount": 13
  },
  {
   "name": "Solutions",
   "questionCount": 4
  },
  {
   "name": "Osmosis",
   "questionCount": 1
  }
 ],
 "chemistry:some-basic-concepts": [
  {
   "name": "Concentration Terms",
   "questionCount": 71
  },
  {
   "name": "Mole Concept",
   "questionCount": 62
  },
  {
   "name": "Quantitative Measures in Chemical Equations",
   "questionCount": 57
  },
  {
   "name": "Some Basic Concepts",
   "questionCount": 9
  },
  {
   "name": "Laws of Chemical Combination",
   "questionCount": 8
  },
  {
   "name": "Significant Figures",
   "questionCount": 1
  }
 ],
 "chemistry:states-of-matter": [
  {
   "name": "Solid State",
   "questionCount": 50
  },
  {
   "name": "States of Matter",
   "questionCount": 43
  },
  {
   "name": "Type of Solids and Their Properties",
   "questionCount": 1
  },
  {
   "name": "Daltons Law of Partial Pressure",
   "questionCount": 1
  }
 ],
 "chemistry:thermodynamics": [
  {
   "name": "Reactions Related to Enthalpies and Hesss Law",
   "questionCount": 67
  },
  {
   "name": "Entropy Free Energy Change and Spontaneity",
   "questionCount": 44
  },
  {
   "name": "First Law of Thermodynamics",
   "questionCount": 43
  },
  {
   "name": "Fundamentals of Thermodynamics",
   "questionCount": 19
  },
  {
   "name": "Second Law of Thermodynamics",
   "questionCount": 5
  },
  {
   "name": "Thermodynamics",
   "questionCount": 3
  }
 ],
 "mathematics:application-of-derivatives": [
  {
   "name": "Maxima and Minima",
   "questionCount": 84
  },
  {
   "name": "Applications of Derivatives",
   "questionCount": 46
  },
  {
   "name": "Monotonicity",
   "questionCount": 39
  },
  {
   "name": "Rate of Change of Quantity",
   "questionCount": 10
  },
  {
   "name": "Mean Value Theorem",
   "questionCount": 1
  }
 ],
 "mathematics:binomial-theorem": [
  {
   "name": "General Term",
   "questionCount": 79
  },
  {
   "name": "Binomial Theorem",
   "questionCount": 57
  },
  {
   "name": "Problems Based On Binomial Co Efficient and Collection of Binomial Co Efficient",
   "questionCount": 34
  },
  {
   "name": "Divisibility Concept and Remainder Concept",
   "questionCount": 25
  },
  {
   "name": "Multinomial Theorem",
   "questionCount": 9
  },
  {
   "name": "Middle Term",
   "questionCount": 5
  },
  {
   "name": "Integral and Fractional Part of a Number",
   "questionCount": 4
  },
  {
   "name": "Binomial Theorem for Any Index",
   "questionCount": 3
  },
  {
   "name": "Negative and Fractional Index",
   "questionCount": 1
  }
 ],
 "mathematics:circles": [
  {
   "name": "Circles",
   "questionCount": 59
  },
  {
   "name": "Basic Theorems of a Circle",
   "questionCount": 25
  },
  {
   "name": "Chord With a Given Middle Point",
   "questionCount": 18
  },
  {
   "name": "Intercepts of a Circle",
   "questionCount": 17
  },
  {
   "name": "Position of a Point With Respect to Circle",
   "questionCount": 9
  },
  {
   "name": "Chord of Contact",
   "questionCount": 5
  },
  {
   "name": "Number of Common Tangents and Position of Two Circle",
   "questionCount": 4
  },
  {
   "name": "Director Circle",
   "questionCount": 3
  },
  {
   "name": "Radical Axis",
   "questionCount": 3
  },
  {
   "name": "Orthogonality of Two Circles",
   "questionCount": 2
  },
  {
   "name": "Parametric Form of a Circle",
   "questionCount": 2
  },
  {
   "name": "Tangent and Normal",
   "questionCount": 2
  },
  {
   "name": "Family of Circle",
   "questionCount": 2
  }
 ],
 "mathematics:complex-numbers": [
  {
   "name": "Relation Between Roots and Coefficients",
   "questionCount": 58
  },
  {
   "name": "Applications of Complex Numbers in Coordinate Geometry",
   "questionCount": 50
  },
  {
   "name": "Algebra of Complex Numbers",
   "questionCount": 39
  },
  {
   "name": "Modulus Function",
   "questionCount": 28
  },
  {
   "name": "Nature of Roots",
   "questionCount": 25
  },
  {
   "name": "Modulus of Complex Numbers",
   "questionCount": 24
  },
  {
   "name": "Conjugate of Complex Numbers",
   "questionCount": 15
  },
  {
   "name": "Argument of Complex Numbers",
   "questionCount": 14
  },
  {
   "name": "De Moivres Theorem",
   "questionCount": 14
  },
  {
   "name": "Algebraic Equations of Higher Degree",
   "questionCount": 12
  },
  {
   "name": "Location of Roots",
   "questionCount": 9
  },
  {
   "name": "Logarithmic Equations",
   "questionCount": 9
  },
  {
   "name": "Common Roots",
   "questionCount": 7
  },
  {
   "name": "Nth Roots of Unity",
   "questionCount": 7
  },
  {
   "name": "Cube Roots of Unity",
   "questionCount": 7
  },
  {
   "name": "Greatest Integer and Fractional Part Functions",
   "questionCount": 6
  },
  {
   "name": "Inequalities",
   "questionCount": 5
  },
  {
   "name": "Complex Numbers",
   "questionCount": 4
  },
  {
   "name": "Range of Quadratic Expression",
   "questionCount": 2
  },
  {
   "name": "Logarithm Inequalities",
   "questionCount": 1
  },
  {
   "name": "Logarithmic Properties",
   "questionCount": 1
  },
  {
   "name": "Square Root of a Complex Number",
   "questionCount": 1
  }
 ],
 "mathematics:conic-sections": [
  {
   "name": "Question Based On Basic Definition and Parametric Representation",
   "questionCount": 115
  },
  {
   "name": "Conic Sections",
   "questionCount": 108
  },
  {
   "name": "Chord of Parabola",
   "questionCount": 25
  },
  {
   "name": "Locus",
   "questionCount": 19
  },
  {
   "name": "Position of Point and Chord Joining of Two Points",
   "questionCount": 17
  },
  {
   "name": "Chord of Ellipse",
   "questionCount": 12
  },
  {
   "name": "Tangent to Parabola",
   "questionCount": 5
  },
  {
   "name": "Rectangular Hyperbola",
   "questionCount": 2
  },
  {
   "name": "Common Tangent",
   "questionCount": 2
  },
  {
   "name": "Tangent to Hyperbola",
   "questionCount": 2
  },
  {
   "name": "Normal to Parabola",
   "questionCount": 1
  },
  {
   "name": "Tangent to Ellipse",
   "questionCount": 1
  }
 ],
 "mathematics:coordinate-geometry": [
  {
   "name": "Centers of Triangle",
   "questionCount": 34
  },
  {
   "name": "Various Forms of Straight Line",
   "questionCount": 26
  },
  {
   "name": "Distance of a Point From a Line",
   "questionCount": 15
  },
  {
   "name": "Straight Lines",
   "questionCount": 14
  },
  {
   "name": "Angle Between Two Lines",
   "questionCount": 12
  },
  {
   "name": "Area of Triangle and Condition of Collinearity",
   "questionCount": 12
  },
  {
   "name": "Locus",
   "questionCount": 11
  },
  {
   "name": "Position of a Point With Respect to a Line",
   "questionCount": 5
  },
  {
   "name": "Angle Bisector",
   "questionCount": 4
  },
  {
   "name": "Section Formula",
   "questionCount": 3
  },
  {
   "name": "Condition of Concurrency",
   "questionCount": 3
  },
  {
   "name": "Distance Formula",
   "questionCount": 2
  },
  {
   "name": "Family of Straight Line",
   "questionCount": 1
  }
 ],
 "mathematics:differential-equations": [
  {
   "name": "Linear Differential Equations",
   "questionCount": 110
  },
  {
   "name": "Solution of Differential Equations By Method of Separation Variables and Homogeneous",
   "questionCount": 93
  },
  {
   "name": "Differential Equations",
   "questionCount": 23
  },
  {
   "name": "Formation of Differential Equations",
   "questionCount": 2
  },
  {
   "name": "Order and Degree",
   "questionCount": 1
  }
 ],
 "mathematics:integral-calculus": [
  {
   "name": "Properties of Definite Integration",
   "questionCount": 212
  },
  {
   "name": "Area Bounded Between the Curves",
   "questionCount": 141
  },
  {
   "name": "Integration By Substitution",
   "questionCount": 50
  },
  {
   "name": "Newton Lebnitz Rule of Differentiation",
   "questionCount": 40
  },
  {
   "name": "Definite Integration",
   "questionCount": 23
  },
  {
   "name": "Integration By Parts",
   "questionCount": 10
  },
  {
   "name": "Area Under Simple Curves in Standard Forms",
   "questionCount": 7
  },
  {
   "name": "Standard Integral",
   "questionCount": 6
  },
  {
   "name": "Integration By Partial Fraction",
   "questionCount": 3
  },
  {
   "name": "Definite Integration By Substitution",
   "questionCount": 3
  },
  {
   "name": "Area under Curves",
   "questionCount": 3
  },
  {
   "name": "Definite Integration By Parts",
   "questionCount": 2
  },
  {
   "name": "Definite Integral As a Limit of Sum",
   "questionCount": 2
  },
  {
   "name": "Definite Integration By Reduction Formula",
   "questionCount": 2
  },
  {
   "name": "Indefinite Integration",
   "questionCount": 2
  },
  {
   "name": "Miscellaneous Forms",
   "questionCount": 1
  }
 ],
 "mathematics:limits-continuity-differentiability": [
  {
   "name": "Differentiability",
   "questionCount": 59
  },
  {
   "name": "Continuity",
   "questionCount": 58
  },
  {
   "name": "Limits of Trigonometric Functions",
   "questionCount": 49
  },
  {
   "name": "Limits of Algebric Function",
   "questionCount": 28
  },
  {
   "name": "Limits of Exponential Functions",
   "questionCount": 20
  },
  {
   "name": "Successive Differentiation",
   "questionCount": 18
  },
  {
   "name": "Differentiation of Logarithmic Function",
   "questionCount": 9
  },
  {
   "name": "Differentiation of Inverse Trigonometric Function",
   "questionCount": 9
  },
  {
   "name": "Differentiation of Implicit Function",
   "questionCount": 8
  },
  {
   "name": "Methods of Differentiation",
   "questionCount": 8
  },
  {
   "name": "Limits, Continuity & Differentiability",
   "questionCount": 8
  },
  {
   "name": "Differentiation of Composite Function",
   "questionCount": 5
  },
  {
   "name": "Differentiation of Parametric Function",
   "questionCount": 3
  },
  {
   "name": "Existance of Limits",
   "questionCount": 3
  },
  {
   "name": "Differentiation of a Function With Respect to Another Function",
   "questionCount": 2
  },
  {
   "name": "Limits of Logarithmic Functions",
   "questionCount": 2
  },
  {
   "name": "Limits",
   "questionCount": 1
  }
 ],
 "mathematics:mathematical-reasoning": [
  {
   "name": "Mathematical Reasoning",
   "questionCount": 103
  }
 ],
 "mathematics:matrices-determinants": [
  {
   "name": "Solutions of System of Linear Equations in Two Or Three Variables Using Determinants and Matrices",
   "questionCount": 115
  },
  {
   "name": "Matrices & Determinants",
   "questionCount": 45
  },
  {
   "name": "Expansion of Determinant",
   "questionCount": 39
  },
  {
   "name": "Operations On Matrices",
   "questionCount": 32
  },
  {
   "name": "Adjoint of a Matrix",
   "questionCount": 20
  },
  {
   "name": "Multiplication of Matrices",
   "questionCount": 19
  },
  {
   "name": "Inverse of a Matrix",
   "questionCount": 18
  },
  {
   "name": "Symmetric and Skew Symmetric Matrices",
   "questionCount": 11
  },
  {
   "name": "Trace of a Matrix",
   "questionCount": 11
  },
  {
   "name": "Transpose of a Matrix",
   "questionCount": 9
  },
  {
   "name": "Properties of Determinants",
   "questionCount": 7
  },
  {
   "name": "Basic of Matrix",
   "questionCount": 1
  },
  {
   "name": "Determinants",
   "questionCount": 1
  },
  {
   "name": "Matrices",
   "questionCount": 1
  },
  {
   "name": "Matrices and Determinants",
   "questionCount": 1
  }
 ],
 "mathematics:permutations-combinations": [
  {
   "name": "Conditional Permutations",
   "questionCount": 52
  },
  {
   "name": "Conditional Combinations",
   "questionCount": 42
  },
  {
   "name": "Number of Combinations",
   "questionCount": 31
  },
  {
   "name": "Number of Permutations",
   "questionCount": 28
  },
  {
   "name": "Application of Permutations and Combination in Geometry",
   "questionCount": 11
  },
  {
   "name": "Divisibility of Numbers",
   "questionCount": 10
  },
  {
   "name": "Permutations & Combinations",
   "questionCount": 4
  },
  {
   "name": "Factorial",
   "questionCount": 3
  },
  {
   "name": "Exponet of Prime P in N",
   "questionCount": 3
  },
  {
   "name": "Circular Permutations",
   "questionCount": 2
  },
  {
   "name": "Sum of Numbers",
   "questionCount": 2
  },
  {
   "name": "Dearrangement",
   "questionCount": 1
  },
  {
   "name": "Distribution of Identical Objects",
   "questionCount": 1
  }
 ],
 "mathematics:probability": [
  {
   "name": "Classical Defininition of Probability",
   "questionCount": 45
  },
  {
   "name": "Probability Distribution of a Random Variable",
   "questionCount": 34
  },
  {
   "name": "Probability",
   "questionCount": 30
  },
  {
   "name": "Permutation and Combination Based Problem",
   "questionCount": 29
  },
  {
   "name": "Conditional Probability and Multiplication Theorem",
   "questionCount": 27
  },
  {
   "name": "Bayes Theorem",
   "questionCount": 17
  },
  {
   "name": "Venn Diagram and Set Theory",
   "questionCount": 7
  },
  {
   "name": "Total Probability Theorem",
   "questionCount": 5
  },
  {
   "name": "Binomial Distribution",
   "questionCount": 3
  },
  {
   "name": "Probability of Independent Events",
   "questionCount": 1
  }
 ],
 "mathematics:sequences-series": [
  {
   "name": "Sequences & Series",
   "questionCount": 84
  },
  {
   "name": "Arithmetic Progression",
   "questionCount": 77
  },
  {
   "name": "Geometric Progression",
   "questionCount": 57
  },
  {
   "name": "Summation of Series",
   "questionCount": 27
  },
  {
   "name": "Am Gm and Hm",
   "questionCount": 17
  },
  {
   "name": "Sequences and Series",
   "questionCount": 3
  },
  {
   "name": "Arithmetico Geometric Progression",
   "questionCount": 3
  },
  {
   "name": "Mathematical Induction",
   "questionCount": 1
  },
  {
   "name": "Harmonic Progression",
   "questionCount": 1
  }
 ],
 "mathematics:sets-relations-functions": [
  {
   "name": "Symmetric Transitive and Reflexive Properties",
   "questionCount": 50
  },
  {
   "name": "Number of Sets and Relations",
   "questionCount": 41
  },
  {
   "name": "Functional Equations",
   "questionCount": 36
  },
  {
   "name": "Classification of Functions",
   "questionCount": 35
  },
  {
   "name": "Composite Functions",
   "questionCount": 30
  },
  {
   "name": "Domain",
   "questionCount": 22
  },
  {
   "name": "Range",
   "questionCount": 18
  },
  {
   "name": "Venn Diagram",
   "questionCount": 14
  },
  {
   "name": "Quadratic Equations",
   "questionCount": 6
  },
  {
   "name": "Sets, Relations & Functions",
   "questionCount": 4
  },
  {
   "name": "Inverse Functions",
   "questionCount": 4
  },
  {
   "name": "Even and Odd Functions",
   "questionCount": 1
  }
 ],
 "mathematics:statistics": [
  {
   "name": "Calculation of Standard Deviation Variance and Mean Deviation of Grouped and Ungrouped Data",
   "questionCount": 105
  },
  {
   "name": "Calculation of Mean Median and Mode of Grouped and Ungrouped Data",
   "questionCount": 13
  },
  {
   "name": "Statistics",
   "questionCount": 3
  }
 ],
 "mathematics:three-dimensional-geometry": [
  {
   "name": "3D Geometry",
   "questionCount": 170
  },
  {
   "name": "Lines in Space",
   "questionCount": 149
  },
  {
   "name": "Direction Cosines and Direction Ratios of a Line",
   "questionCount": 11
  },
  {
   "name": "Three Dimensional Geometry",
   "questionCount": 2
  }
 ],
 "mathematics:trigonometry": [
  {
   "name": "Trigonometry",
   "questionCount": 77
  },
  {
   "name": "Properties of Inverse Trigonometric Functions",
   "questionCount": 44
  },
  {
   "name": "Solving Trigonometric Equations",
   "questionCount": 19
  },
  {
   "name": "Domain and Range of Inverse Trigonometric Functions",
   "questionCount": 17
  },
  {
   "name": "Principal Value of Inverse Trigonometric Functions",
   "questionCount": 16
  },
  {
   "name": "Multiple and Sub Multiple Angle Formula",
   "questionCount": 14
  },
  {
   "name": "Fundamental Identities",
   "questionCount": 9
  },
  {
   "name": "Sum Upto N Terms and Infinite Terms of Inverse Series",
   "questionCount": 8
  },
  {
   "name": "Addition and Subtraction Formula",
   "questionCount": 8
  },
  {
   "name": "Trigonometric Ratio of Standard Angles",
   "questionCount": 7
  },
  {
   "name": "Transformation Formula",
   "questionCount": 6
  },
  {
   "name": "Inverse Trigonometry",
   "questionCount": 5
  },
  {
   "name": "Trigonometric Series",
   "questionCount": 4
  },
  {
   "name": "Range of Trigonometric Functions",
   "questionCount": 4
  },
  {
   "name": "Summation Series Problems",
   "questionCount": 3
  },
  {
   "name": "Inverse Trigonometric Equations",
   "questionCount": 3
  },
  {
   "name": "Cosine Rule",
   "questionCount": 2
  },
  {
   "name": "Reduction Formula",
   "questionCount": 1
  },
  {
   "name": "Trigonometric Equations",
   "questionCount": 1
  },
  {
   "name": "Heights and Distances",
   "questionCount": 1
  },
  {
   "name": "Circumcenter Incenter and Orthocenter",
   "questionCount": 1
  },
  {
   "name": "Basic Definition of Trigonometric Function",
   "questionCount": 1
  }
 ],
 "mathematics:vectors": [
  {
   "name": "Vector Or Cross Product of Two Vectors and Its Applications",
   "questionCount": 101
  },
  {
   "name": "Scalar Or Dot Product of Two Vectors and Its Applications",
   "questionCount": 51
  },
  {
   "name": "Vectors",
   "questionCount": 51
  },
  {
   "name": "Algebra and Modulus of Vectors",
   "questionCount": 23
  },
  {
   "name": "Scalar and Vector Triple Product",
   "questionCount": 4
  },
  {
   "name": "Vector Algebra",
   "questionCount": 1
  }
 ],
 "physics:atoms-and-nuclei": [
  {
   "name": "Bohrs Model and Hydrogen Spectrum",
   "questionCount": 103
  },
  {
   "name": "Nuclei",
   "questionCount": 66
  },
  {
   "name": "Nuclear Fission and Fusion and Binding Energy",
   "questionCount": 43
  },
  {
   "name": "Nucleus and Radioactivity",
   "questionCount": 12
  },
  {
   "name": "Alpha Particle Scattering and Rutherford Model of Atom",
   "questionCount": 9
  },
  {
   "name": "Atoms",
   "questionCount": 2
  }
 ],
 "physics:current-electricity": [
  {
   "name": "Electric Power and Heating Effect of Current",
   "questionCount": 44
  },
  {
   "name": "Galvanometer Voltmeter and Ammeter",
   "questionCount": 43
  },
  {
   "name": "Combination of Resistances",
   "questionCount": 43
  },
  {
   "name": "Kirchhoffs Circuit Laws",
   "questionCount": 35
  },
  {
   "name": "Current Electricity",
   "questionCount": 34
  },
  {
   "name": "Resistance and Resistivity",
   "questionCount": 29
  },
  {
   "name": "Electric Current Current Density and Drift Velocity",
   "questionCount": 21
  },
  {
   "name": "Electric Cell Or Battery",
   "questionCount": 19
  },
  {
   "name": "Meter Bridge",
   "questionCount": 17
  },
  {
   "name": "Wheatstone Bridge",
   "questionCount": 15
  },
  {
   "name": "Ohms Law",
   "questionCount": 3
  },
  {
   "name": "Potentiometer",
   "questionCount": 3
  }
 ],
 "physics:dual-nature-of-matter": [
  {
   "name": "Photoelectric Effect",
   "questionCount": 76
  },
  {
   "name": "Matter Waves Davisson and Germer Experiment",
   "questionCount": 69
  },
  {
   "name": "Particle Nature of Light the Photon",
   "questionCount": 24
  },
  {
   "name": "Dual Nature of Radiation and Matter",
   "questionCount": 7
  }
 ],
 "physics:electromagnetic-induction": [
  {
   "name": "Ac Circuits and Power in Ac Circuits",
   "questionCount": 119
  },
  {
   "name": "Motional Emf and Eddy Current",
   "questionCount": 46
  },
  {
   "name": "Magnetic Flux Faradays and Lenzs Laws",
   "questionCount": 38
  },
  {
   "name": "Inductance Self and Mutual",
   "questionCount": 35
  },
  {
   "name": "Growth and Decay of Current",
   "questionCount": 17
  },
  {
   "name": "Ac Generator and Transformer",
   "questionCount": 14
  },
  {
   "name": "Alternating Current",
   "questionCount": 11
  },
  {
   "name": "L C Oscillator",
   "questionCount": 3
  },
  {
   "name": "Electromagnetic Induction",
   "questionCount": 1
  }
 ],
 "physics:electromagnetic-waves": [
  {
   "name": "Displacement Current and Properties of Em Waves",
   "questionCount": 133
  },
  {
   "name": "Em Spectrum",
   "questionCount": 15
  },
  {
   "name": "Electromagnetic Waves",
   "questionCount": 4
  }
 ],
 "physics:electronic-devices": [
  {
   "name": "Semiconductor Electronics",
   "questionCount": 120
  },
  {
   "name": "Semiconductor and P N Junction Diode",
   "questionCount": 97
  },
  {
   "name": "Digital Circuits",
   "questionCount": 65
  },
  {
   "name": "Logic Gates",
   "questionCount": 1
  }
 ],
 "physics:electrostatics": [
  {
   "name": "Electric Field and Electric Field Intensity",
   "questionCount": 62
  },
  {
   "name": "Electric Potential Energy and Electric Potential",
   "questionCount": 58
  },
  {
   "name": "Capacitors With Dielectric",
   "questionCount": 49
  },
  {
   "name": "Electric Flux and Gauss Law",
   "questionCount": 40
  },
  {
   "name": "Electric Dipole",
   "questionCount": 36
  },
  {
   "name": "Electric Charges and Coulombs Law",
   "questionCount": 31
  },
  {
   "name": "Capacitor in Circuit",
   "questionCount": 27
  },
  {
   "name": "Combination of Capacitors",
   "questionCount": 25
  },
  {
   "name": "Electric Energy Stored By Capacitor",
   "questionCount": 16
  },
  {
   "name": "Parallel Plate Capacitor",
   "questionCount": 8
  },
  {
   "name": "Rc Circuit",
   "questionCount": 8
  },
  {
   "name": "Capacitance",
   "questionCount": 7
  },
  {
   "name": "Conductors",
   "questionCount": 5
  },
  {
   "name": "Electric Potential and Capacitance",
   "questionCount": 4
  },
  {
   "name": "Electrostatic Force",
   "questionCount": 1
  }
 ],
 "physics:gravitation": [
  {
   "name": "Escape Speed and Motion of Satellites",
   "questionCount": 58
  },
  {
   "name": "Acceleration Due to Gravity and Its Variation",
   "questionCount": 47
  },
  {
   "name": "Keplers Law and Universal Law of Gravitation",
   "questionCount": 42
  },
  {
   "name": "Gravitational Potential and Gravitational Potential Energy",
   "questionCount": 20
  },
  {
   "name": "Gravitational Field and Potential",
   "questionCount": 3
  },
  {
   "name": "Gravitation",
   "questionCount": 2
  }
 ],
 "physics:kinematics": [
  {
   "name": "Projectile Motion",
   "questionCount": 64
  },
  {
   "name": "Vector Arithmetic",
   "questionCount": 24
  },
  {
   "name": "Motion Under Gravity",
   "questionCount": 24
  },
  {
   "name": "Graph Based Problem",
   "questionCount": 21
  },
  {
   "name": "Constant Acceleration Motion",
   "questionCount": 19
  },
  {
   "name": "Variable Acceleration Motion",
   "questionCount": 13
  },
  {
   "name": "Relative Motion in Two Dimension",
   "questionCount": 13
  },
  {
   "name": "Dot Product and Cross Product",
   "questionCount": 10
  },
  {
   "name": "Relative Motion in One Dimension",
   "questionCount": 9
  },
  {
   "name": "River Boat Problems",
   "questionCount": 8
  },
  {
   "name": "Average Velocity and Instantaneous Velocity",
   "questionCount": 7
  },
  {
   "name": "Average Speed and Instantaneous Speed",
   "questionCount": 6
  },
  {
   "name": "Vector Projections",
   "questionCount": 5
  },
  {
   "name": "Average Acceleration and Instantaneous Acceleration",
   "questionCount": 3
  },
  {
   "name": "Motion in a Straight Line",
   "questionCount": 3
  },
  {
   "name": "Rain Man Problems",
   "questionCount": 2
  },
  {
   "name": "Vectors",
   "questionCount": 1
  },
  {
   "name": "Motion in a Plane",
   "questionCount": 1
  },
  {
   "name": "Distance and Displacement",
   "questionCount": 1
  }
 ],
 "physics:kinetic-theory": [
  {
   "name": "Gas Laws",
   "questionCount": 31
  },
  {
   "name": "Speed of Gas",
   "questionCount": 27
  },
  {
   "name": "Degree of Freedom and Specific Heat",
   "questionCount": 25
  },
  {
   "name": "Pressure and Kinetic Interpretation of Temperature",
   "questionCount": 20
  },
  {
   "name": "Law of Equipartition and Internal Energy",
   "questionCount": 19
  },
  {
   "name": "Mean Free Path",
   "questionCount": 17
  },
  {
   "name": "Collision Frequency",
   "questionCount": 1
  }
 ],
 "physics:laws-of-motion": [
  {
   "name": "Collision",
   "questionCount": 45
  },
  {
   "name": "Newtons Laws of Motion",
   "questionCount": 35
  },
  {
   "name": "Friction Force",
   "questionCount": 35
  },
  {
   "name": "Uniform Circular Motion",
   "questionCount": 35
  },
  {
   "name": "Impulse Momentum Theorem",
   "questionCount": 27
  },
  {
   "name": "Motion of Connected Bodies",
   "questionCount": 18
  },
  {
   "name": "Equilibrium of a Particle",
   "questionCount": 15
  },
  {
   "name": "Circular Motion in Horizontal Plane",
   "questionCount": 11
  },
  {
   "name": "Motion On an Inclined Plane",
   "questionCount": 11
  },
  {
   "name": "Circular Motion in Vertical Plane",
   "questionCount": 11
  },
  {
   "name": "Center of Mass of Continuous Mass Distribution",
   "questionCount": 10
  },
  {
   "name": "Center of Mass of Discrete Particles",
   "questionCount": 9
  },
  {
   "name": "Motion of Center of Mass",
   "questionCount": 5
  },
  {
   "name": "Motion of a Vehicle Centrifugal Force and Rotation of Earth",
   "questionCount": 5
  },
  {
   "name": "Non Uniform Circular Motion",
   "questionCount": 5
  },
  {
   "name": "Newton's Laws of Motion",
   "questionCount": 5
  },
  {
   "name": "Cavity Problems",
   "questionCount": 4
  },
  {
   "name": "Spring Force",
   "questionCount": 3
  },
  {
   "name": "Spring Mass System",
   "questionCount": 3
  },
  {
   "name": "Variable Mass",
   "questionCount": 2
  },
  {
   "name": "Radius of Curvature",
   "questionCount": 1
  }
 ],
 "physics:magnetic-effects-of-current": [
  {
   "name": "Biot Savarts Law and Magnetic Field Due to Current Carrying Wire",
   "questionCount": 62
  },
  {
   "name": "Motion of Charged Particle Inside Magnetic Field",
   "questionCount": 61
  },
  {
   "name": "Magnetic Properties of Matter",
   "questionCount": 34
  },
  {
   "name": "Force and Torque On Current Carrying Conductor",
   "questionCount": 29
  },
  {
   "name": "Magnetic Moment",
   "questionCount": 15
  },
  {
   "name": "Bar Magnet Or Magnetic Dipole",
   "questionCount": 14
  },
  {
   "name": "Magnetism and Matter",
   "questionCount": 14
  },
  {
   "name": "Amperes Circuital Law",
   "questionCount": 12
  },
  {
   "name": "Moving Coil Galvanometer",
   "questionCount": 11
  },
  {
   "name": "Moving Charges and Magnetism",
   "questionCount": 8
  },
  {
   "name": "Magnetic Field of Moving Charge",
   "questionCount": 2
  }
 ],
 "physics:oscillations": [
  {
   "name": "Simple Harmonic Motion",
   "questionCount": 72
  },
  {
   "name": "Some Systems of Executing Shm",
   "questionCount": 53
  },
  {
   "name": "Oscillations",
   "questionCount": 7
  }
 ],
 "physics:properties-of-solids-and-liquids": [
  {
   "name": "Youngs Modulus and Elongation of Wires",
   "questionCount": 49
  },
  {
   "name": "Stokes Law and Terminal Velocity",
   "questionCount": 29
  },
  {
   "name": "Surface Tension and Surface Energy",
   "questionCount": 25
  },
  {
   "name": "Equation of Continuity and Bernoullis Theorem",
   "questionCount": 18
  },
  {
   "name": "Conduction",
   "questionCount": 18
  },
  {
   "name": "Calorimetry",
   "questionCount": 15
  },
  {
   "name": "Change of State and Latent Heat",
   "questionCount": 15
  },
  {
   "name": "Excess Pressure in Drops and Bubbles",
   "questionCount": 15
  },
  {
   "name": "Bulk Modulus and Compressibility",
   "questionCount": 15
  },
  {
   "name": "Angle of Contact and Capillary Rise",
   "questionCount": 14
  },
  {
   "name": "Speed of Efflux and Applications of Bernoulli",
   "questionCount": 14
  },
  {
   "name": "Thermal Expansion",
   "questionCount": 14
  },
  {
   "name": "Archimedes Principle and Floatation",
   "questionCount": 11
  },
  {
   "name": "Stress Strain and Hookes Law",
   "questionCount": 11
  },
  {
   "name": "Thermal Properties of Matter",
   "questionCount": 11
  },
  {
   "name": "Variation of Pressure With Depth",
   "questionCount": 10
  },
  {
   "name": "Thermal Stress",
   "questionCount": 9
  },
  {
   "name": "Thermometers and Temperature Scale",
   "questionCount": 8
  },
  {
   "name": "Elastic Potential Energy",
   "questionCount": 8
  },
  {
   "name": "Density Pressure and Pascals Law",
   "questionCount": 7
  },
  {
   "name": "Modulus of Rigidity and Poissons Ratio",
   "questionCount": 5
  },
  {
   "name": "Viscosity and Poiseuilles Equation",
   "questionCount": 5
  },
  {
   "name": "Mechanical Properties of Solids",
   "questionCount": 5
  },
  {
   "name": "Newtons Law of Cooling",
   "questionCount": 4
  },
  {
   "name": "Stress Strain Curve and Elastic Behaviour",
   "questionCount": 4
  },
  {
   "name": "Pressure in Accelerated and Rotating Liquids",
   "questionCount": 3
  },
  {
   "name": "Reynolds Number and Types of Flow",
   "questionCount": 3
  },
  {
   "name": "Blackbody Radiation Stefan and Wiens Law",
   "questionCount": 2
  },
  {
   "name": "Mechanical Properties of Fluids",
   "questionCount": 1
  }
 ],
 "physics:ray-optics": [
  {
   "name": "Refraction Tir and Prism",
   "questionCount": 90
  },
  {
   "name": "Lenses",
   "questionCount": 80
  },
  {
   "name": "Reflection of Light",
   "questionCount": 35
  },
  {
   "name": "Optical Instruments",
   "questionCount": 13
  },
  {
   "name": "Ray Optics",
   "questionCount": 7
  },
  {
   "name": "Total Internal Reflection",
   "questionCount": 1
  },
  {
   "name": "Lens Combination",
   "questionCount": 1
  }
 ],
 "physics:rotational-motion": [
  {
   "name": "Moment of Inertia",
   "questionCount": 70
  },
  {
   "name": "Combined Translational and Rotational Motion",
   "questionCount": 50
  },
  {
   "name": "Angular Momentum",
   "questionCount": 38
  },
  {
   "name": "Torque",
   "questionCount": 35
  },
  {
   "name": "Rotational Motion About Fixed Axis of Rigid Body",
   "questionCount": 17
  },
  {
   "name": "Angular Momentum Conservation",
   "questionCount": 8
  },
  {
   "name": "Rotational Motion",
   "questionCount": 4
  },
  {
   "name": "Collision of Rigid Bodies",
   "questionCount": 2
  },
  {
   "name": "Toppling",
   "questionCount": 1
  },
  {
   "name": "Centre of Mass, Momentum and Collision",
   "questionCount": 1
  }
 ],
 "physics:thermodynamics": [
  {
   "name": "Isothermal and Adiabatic Processes",
   "questionCount": 46
  },
  {
   "name": "Thermodynamics",
   "questionCount": 38
  },
  {
   "name": "Specific Heats of Gases and Mayers Relation",
   "questionCount": 24
  },
  {
   "name": "Zeroth and First Law of Thermodynamics",
   "questionCount": 23
  },
  {
   "name": "Isobaric Isochoric and Polytropic Processes",
   "questionCount": 21
  },
  {
   "name": "Work Done in Thermodynamic Process",
   "questionCount": 17
  },
  {
   "name": "Heat Engines Refrigerators and Second Law",
   "questionCount": 2
  },
  {
   "name": "Carnot Engine",
   "questionCount": 1
  },
  {
   "name": "Specific Heat",
   "questionCount": 1
  },
  {
   "name": "Thermodynamic Process",
   "questionCount": 1
  }
 ],
 "physics:units-and-measurements": [
  {
   "name": "Dimensions of Physical Quantities",
   "questionCount": 105
  },
  {
   "name": "Errors in Measurement",
   "questionCount": 62
  },
  {
   "name": "Vernier Calipers",
   "questionCount": 24
  },
  {
   "name": "Screw Gauge",
   "questionCount": 20
  },
  {
   "name": "Unit of Physical Quantities",
   "questionCount": 15
  },
  {
   "name": "Units and Measurements",
   "questionCount": 6
  }
 ],
 "physics:wave-optics": [
  {
   "name": "Huygens Principle and Interference of Light",
   "questionCount": 96
  },
  {
   "name": "Polarisation",
   "questionCount": 25
  },
  {
   "name": "Diffraction and Doppler Effect of Light",
   "questionCount": 20
  },
  {
   "name": "Optical Instruments",
   "questionCount": 7
  },
  {
   "name": "Wave Optics",
   "questionCount": 4
  }
 ],
 "physics:waves": [
  {
   "name": "Basic of Waves and Progressive Waves",
   "questionCount": 53
  },
  {
   "name": "Superposition and Reflection of Waves",
   "questionCount": 42
  },
  {
   "name": "Waves",
   "questionCount": 27
  },
  {
   "name": "Sound Waves and Doppler Effect",
   "questionCount": 1
  }
 ],
 "physics:work-energy-power": [
  {
   "name": "Energy",
   "questionCount": 55
  },
  {
   "name": "Work",
   "questionCount": 31
  },
  {
   "name": "Power",
   "questionCount": 21
  },
  {
   "name": "Work Energy Theorem",
   "questionCount": 5
  },
  {
   "name": "Kinetic Energy",
   "questionCount": 3
  },
  {
   "name": "Mechanical Energy Conservation",
   "questionCount": 3
  },
  {
   "name": "Potential Energy",
   "questionCount": 1
  },
  {
   "name": "Work, Energy and Power",
   "questionCount": 1
  }
 ]
}

/** Canonical chapter counts for a single year, keyed `${year}:${chapterKey}`.
 * Same generation source as above. Lets /api/pyq?year= breakdown sum exactly
 * to the canonical year total without a per-year id-IN _count query (CPU +
 * DB-presence drift vs the year overview). */
export const CANONICAL_CHAPTER_YEAR_COUNTS: Record<string, number> = {
 "2019:chemistry:alcohols-phenols-ethers": 15,
 "2019:chemistry:aldehydes-ketones": 30,
 "2019:chemistry:amines": 21,
 "2019:chemistry:atomic-structure": 16,
 "2019:chemistry:basic-principles-of-organic-chemistry": 30,
 "2019:chemistry:biomolecules": 17,
 "2019:chemistry:chemical-bonding": 13,
 "2019:chemistry:chemical-kinetics": 16,
 "2019:chemistry:chemistry-in-everyday-life": 24,
 "2019:chemistry:coordination-compounds": 33,
 "2019:chemistry:d-and-f-block-elements": 14,
 "2019:chemistry:electrochemistry": 15,
 "2019:chemistry:equilibrium": 21,
 "2019:chemistry:haloalkanes": 18,
 "2019:chemistry:hydrocarbons": 15,
 "2019:chemistry:p-block-elements": 22,
 "2019:chemistry:periodic-table": 27,
 "2019:chemistry:polymers": 10,
 "2019:chemistry:redox-reactions": 6,
 "2019:chemistry:s-block-elements": 15,
 "2019:chemistry:salt-analysis": 16,
 "2019:chemistry:solutions": 32,
 "2019:chemistry:some-basic-concepts": 16,
 "2019:chemistry:states-of-matter": 16,
 "2019:chemistry:thermodynamics": 22,
 "2019:mathematics:application-of-derivatives": 21,
 "2019:mathematics:binomial-theorem": 22,
 "2019:mathematics:circles": 21,
 "2019:mathematics:complex-numbers": 34,
 "2019:mathematics:conic-sections": 37,
 "2019:mathematics:coordinate-geometry": 18,
 "2019:mathematics:differential-equations": 17,
 "2019:mathematics:integral-calculus": 51,
 "2019:mathematics:limits-continuity-differentiability": 36,
 "2019:mathematics:mathematical-reasoning": 15,
 "2019:mathematics:matrices-determinants": 32,
 "2019:mathematics:permutations-combinations": 12,
 "2019:mathematics:probability": 19,
 "2019:mathematics:sequences-series": 31,
 "2019:mathematics:sets-relations-functions": 20,
 "2019:mathematics:statistics": 14,
 "2019:mathematics:three-dimensional-geometry": 32,
 "2019:mathematics:trigonometry": 32,
 "2019:mathematics:vectors": 16,
 "2019:physics:atoms-and-nuclei": 19,
 "2019:physics:current-electricity": 44,
 "2019:physics:dual-nature-of-matter": 16,
 "2019:physics:electromagnetic-induction": 22,
 "2019:physics:electromagnetic-waves": 16,
 "2019:physics:electronic-devices": 31,
 "2019:physics:electrostatics": 44,
 "2019:physics:gravitation": 15,
 "2019:physics:kinematics": 22,
 "2019:physics:kinetic-theory": 14,
 "2019:physics:laws-of-motion": 28,
 "2019:physics:magnetic-effects-of-current": 31,
 "2019:physics:oscillations": 13,
 "2019:physics:properties-of-solids-and-liquids": 37,
 "2019:physics:ray-optics": 22,
 "2019:physics:rotational-motion": 32,
 "2019:physics:thermodynamics": 17,
 "2019:physics:units-and-measurements": 15,
 "2019:physics:wave-optics": 15,
 "2019:physics:waves": 21,
 "2019:physics:work-energy-power": 6,
 "2020:chemistry:alcohols-phenols-ethers": 13,
 "2020:chemistry:aldehydes-ketones": 21,
 "2020:chemistry:amines": 15,
 "2020:chemistry:atomic-structure": 13,
 "2020:chemistry:basic-principles-of-organic-chemistry": 22,
 "2020:chemistry:biomolecules": 14,
 "2020:chemistry:chemical-bonding": 19,
 "2020:chemistry:chemical-kinetics": 15,
 "2020:chemistry:chemistry-in-everyday-life": 15,
 "2020:chemistry:coordination-compounds": 32,
 "2020:chemistry:d-and-f-block-elements": 13,
 "2020:chemistry:electrochemistry": 17,
 "2020:chemistry:equilibrium": 21,
 "2020:chemistry:haloalkanes": 17,
 "2020:chemistry:hydrocarbons": 14,
 "2020:chemistry:p-block-elements": 15,
 "2020:chemistry:periodic-table": 23,
 "2020:chemistry:polymers": 5,
 "2020:chemistry:redox-reactions": 8,
 "2020:chemistry:s-block-elements": 7,
 "2020:chemistry:salt-analysis": 12,
 "2020:chemistry:solutions": 28,
 "2020:chemistry:some-basic-concepts": 19,
 "2020:chemistry:states-of-matter": 10,
 "2020:chemistry:thermodynamics": 12,
 "2020:mathematics:application-of-derivatives": 28,
 "2020:mathematics:binomial-theorem": 18,
 "2020:mathematics:circles": 10,
 "2020:mathematics:complex-numbers": 34,
 "2020:mathematics:conic-sections": 26,
 "2020:mathematics:coordinate-geometry": 11,
 "2020:mathematics:differential-equations": 17,
 "2020:mathematics:integral-calculus": 39,
 "2020:mathematics:limits-continuity-differentiability": 33,
 "2020:mathematics:mathematical-reasoning": 16,
 "2020:mathematics:matrices-determinants": 32,
 "2020:mathematics:permutations-combinations": 15,
 "2020:mathematics:probability": 17,
 "2020:mathematics:sequences-series": 27,
 "2020:mathematics:sets-relations-functions": 17,
 "2020:mathematics:statistics": 15,
 "2020:mathematics:three-dimensional-geometry": 18,
 "2020:mathematics:trigonometry": 12,
 "2020:mathematics:vectors": 15,
 "2020:physics:atoms-and-nuclei": 16,
 "2020:physics:current-electricity": 22,
 "2020:physics:dual-nature-of-matter": 18,
 "2020:physics:electromagnetic-induction": 22,
 "2020:physics:electromagnetic-waves": 15,
 "2020:physics:electronic-devices": 18,
 "2020:physics:electrostatics": 36,
 "2020:physics:gravitation": 16,
 "2020:physics:kinematics": 14,
 "2020:physics:kinetic-theory": 18,
 "2020:physics:laws-of-motion": 25,
 "2020:physics:magnetic-effects-of-current": 26,
 "2020:physics:oscillations": 4,
 "2020:physics:properties-of-solids-and-liquids": 30,
 "2020:physics:ray-optics": 19,
 "2020:physics:rotational-motion": 27,
 "2020:physics:thermodynamics": 15,
 "2020:physics:units-and-measurements": 18,
 "2020:physics:wave-optics": 14,
 "2020:physics:waves": 16,
 "2020:physics:work-energy-power": 11,
 "2021:chemistry:alcohols-phenols-ethers": 24,
 "2021:chemistry:aldehydes-ketones": 46,
 "2021:chemistry:amines": 50,
 "2021:chemistry:atomic-structure": 25,
 "2021:chemistry:basic-principles-of-organic-chemistry": 54,
 "2021:chemistry:biomolecules": 28,
 "2021:chemistry:chemical-bonding": 30,
 "2021:chemistry:chemical-kinetics": 27,
 "2021:chemistry:chemistry-in-everyday-life": 35,
 "2021:chemistry:coordination-compounds": 39,
 "2021:chemistry:d-and-f-block-elements": 36,
 "2021:chemistry:electrochemistry": 21,
 "2021:chemistry:equilibrium": 33,
 "2021:chemistry:haloalkanes": 25,
 "2021:chemistry:hydrocarbons": 23,
 "2021:chemistry:p-block-elements": 36,
 "2021:chemistry:periodic-table": 41,
 "2021:chemistry:polymers": 14,
 "2021:chemistry:redox-reactions": 10,
 "2021:chemistry:s-block-elements": 18,
 "2021:chemistry:salt-analysis": 35,
 "2021:chemistry:solutions": 49,
 "2021:chemistry:some-basic-concepts": 32,
 "2021:chemistry:states-of-matter": 25,
 "2021:chemistry:thermodynamics": 24,
 "2021:mathematics:application-of-derivatives": 32,
 "2021:mathematics:binomial-theorem": 38,
 "2021:mathematics:circles": 29,
 "2021:mathematics:complex-numbers": 57,
 "2021:mathematics:conic-sections": 45,
 "2021:mathematics:coordinate-geometry": 21,
 "2021:mathematics:differential-equations": 43,
 "2021:mathematics:integral-calculus": 86,
 "2021:mathematics:limits-continuity-differentiability": 51,
 "2021:mathematics:mathematical-reasoning": 24,
 "2021:mathematics:matrices-determinants": 62,
 "2021:mathematics:permutations-combinations": 27,
 "2021:mathematics:probability": 34,
 "2021:mathematics:sequences-series": 36,
 "2021:mathematics:sets-relations-functions": 33,
 "2021:mathematics:statistics": 20,
 "2021:mathematics:three-dimensional-geometry": 55,
 "2021:mathematics:trigonometry": 50,
 "2021:mathematics:vectors": 37,
 "2021:physics:atoms-and-nuclei": 35,
 "2021:physics:current-electricity": 48,
 "2021:physics:dual-nature-of-matter": 34,
 "2021:physics:electromagnetic-induction": 53,
 "2021:physics:electromagnetic-waves": 24,
 "2021:physics:electronic-devices": 68,
 "2021:physics:electrostatics": 55,
 "2021:physics:gravitation": 34,
 "2021:physics:kinematics": 44,
 "2021:physics:kinetic-theory": 25,
 "2021:physics:laws-of-motion": 55,
 "2021:physics:magnetic-effects-of-current": 33,
 "2021:physics:oscillations": 36,
 "2021:physics:properties-of-solids-and-liquids": 43,
 "2021:physics:ray-optics": 32,
 "2021:physics:rotational-motion": 37,
 "2021:physics:thermodynamics": 33,
 "2021:physics:units-and-measurements": 38,
 "2021:physics:wave-optics": 19,
 "2021:physics:waves": 16,
 "2021:physics:work-energy-power": 18,
 "2022:chemistry:alcohols-phenols-ethers": 26,
 "2022:chemistry:aldehydes-ketones": 31,
 "2022:chemistry:amines": 30,
 "2022:chemistry:atomic-structure": 25,
 "2022:chemistry:basic-principles-of-organic-chemistry": 54,
 "2022:chemistry:biomolecules": 26,
 "2022:chemistry:chemical-bonding": 34,
 "2022:chemistry:chemical-kinetics": 24,
 "2022:chemistry:chemistry-in-everyday-life": 43,
 "2022:chemistry:coordination-compounds": 36,
 "2022:chemistry:d-and-f-block-elements": 32,
 "2022:chemistry:electrochemistry": 24,
 "2022:chemistry:equilibrium": 27,
 "2022:chemistry:haloalkanes": 16,
 "2022:chemistry:hydrocarbons": 16,
 "2022:chemistry:p-block-elements": 39,
 "2022:chemistry:periodic-table": 34,
 "2022:chemistry:polymers": 20,
 "2022:chemistry:redox-reactions": 12,
 "2022:chemistry:s-block-elements": 20,
 "2022:chemistry:salt-analysis": 27,
 "2022:chemistry:solutions": 45,
 "2022:chemistry:some-basic-concepts": 33,
 "2022:chemistry:states-of-matter": 22,
 "2022:chemistry:thermodynamics": 24,
 "2022:mathematics:application-of-derivatives": 35,
 "2022:mathematics:binomial-theorem": 29,
 "2022:mathematics:circles": 27,
 "2022:mathematics:complex-numbers": 52,
 "2022:mathematics:conic-sections": 49,
 "2022:mathematics:coordinate-geometry": 19,
 "2022:mathematics:differential-equations": 43,
 "2022:mathematics:integral-calculus": 76,
 "2022:mathematics:limits-continuity-differentiability": 42,
 "2022:mathematics:mathematical-reasoning": 24,
 "2022:mathematics:matrices-determinants": 49,
 "2022:mathematics:permutations-combinations": 22,
 "2022:mathematics:probability": 33,
 "2022:mathematics:sequences-series": 41,
 "2022:mathematics:sets-relations-functions": 34,
 "2022:mathematics:statistics": 14,
 "2022:mathematics:three-dimensional-geometry": 50,
 "2022:mathematics:trigonometry": 50,
 "2022:mathematics:vectors": 31,
 "2022:physics:atoms-and-nuclei": 37,
 "2022:physics:current-electricity": 51,
 "2022:physics:dual-nature-of-matter": 24,
 "2022:physics:electromagnetic-induction": 48,
 "2022:physics:electromagnetic-waves": 24,
 "2022:physics:electronic-devices": 55,
 "2022:physics:electrostatics": 54,
 "2022:physics:gravitation": 25,
 "2022:physics:kinematics": 42,
 "2022:physics:kinetic-theory": 19,
 "2022:physics:laws-of-motion": 57,
 "2022:physics:magnetic-effects-of-current": 44,
 "2022:physics:oscillations": 18,
 "2022:physics:properties-of-solids-and-liquids": 56,
 "2022:physics:ray-optics": 28,
 "2022:physics:rotational-motion": 23,
 "2022:physics:thermodynamics": 26,
 "2022:physics:units-and-measurements": 32,
 "2022:physics:wave-optics": 20,
 "2022:physics:waves": 19,
 "2022:physics:work-energy-power": 18,
 "2023:chemistry:alcohols-phenols-ethers": 24,
 "2023:chemistry:aldehydes-ketones": 37,
 "2023:chemistry:amines": 29,
 "2023:chemistry:atomic-structure": 30,
 "2023:chemistry:basic-principles-of-organic-chemistry": 39,
 "2023:chemistry:biomolecules": 25,
 "2023:chemistry:chemical-bonding": 32,
 "2023:chemistry:chemical-kinetics": 23,
 "2023:chemistry:chemistry-in-everyday-life": 40,
 "2023:chemistry:coordination-compounds": 50,
 "2023:chemistry:d-and-f-block-elements": 25,
 "2023:chemistry:electrochemistry": 26,
 "2023:chemistry:equilibrium": 28,
 "2023:chemistry:haloalkanes": 18,
 "2023:chemistry:hydrocarbons": 21,
 "2023:chemistry:p-block-elements": 25,
 "2023:chemistry:periodic-table": 32,
 "2023:chemistry:polymers": 12,
 "2023:chemistry:redox-reactions": 10,
 "2023:chemistry:s-block-elements": 38,
 "2023:chemistry:salt-analysis": 32,
 "2023:chemistry:solutions": 46,
 "2023:chemistry:some-basic-concepts": 34,
 "2023:chemistry:states-of-matter": 20,
 "2023:chemistry:thermodynamics": 24,
 "2023:mathematics:application-of-derivatives": 17,
 "2023:mathematics:binomial-theorem": 46,
 "2023:mathematics:circles": 20,
 "2023:mathematics:complex-numbers": 51,
 "2023:mathematics:conic-sections": 35,
 "2023:mathematics:coordinate-geometry": 15,
 "2023:mathematics:differential-equations": 27,
 "2023:mathematics:integral-calculus": 74,
 "2023:mathematics:limits-continuity-differentiability": 32,
 "2023:mathematics:mathematical-reasoning": 24,
 "2023:mathematics:matrices-determinants": 49,
 "2023:mathematics:permutations-combinations": 47,
 "2023:mathematics:probability": 28,
 "2023:mathematics:sequences-series": 39,
 "2023:mathematics:sets-relations-functions": 48,
 "2023:mathematics:statistics": 21,
 "2023:mathematics:three-dimensional-geometry": 70,
 "2023:mathematics:trigonometry": 29,
 "2023:mathematics:vectors": 48,
 "2023:physics:atoms-and-nuclei": 44,
 "2023:physics:current-electricity": 48,
 "2023:physics:dual-nature-of-matter": 26,
 "2023:physics:electromagnetic-induction": 50,
 "2023:physics:electromagnetic-waves": 25,
 "2023:physics:electronic-devices": 49,
 "2023:physics:electrostatics": 53,
 "2023:physics:gravitation": 38,
 "2023:physics:kinematics": 40,
 "2023:physics:kinetic-theory": 22,
 "2023:physics:laws-of-motion": 41,
 "2023:physics:magnetic-effects-of-current": 41,
 "2023:physics:oscillations": 24,
 "2023:physics:properties-of-solids-and-liquids": 52,
 "2023:physics:ray-optics": 29,
 "2023:physics:rotational-motion": 28,
 "2023:physics:thermodynamics": 22,
 "2023:physics:units-and-measurements": 25,
 "2023:physics:wave-optics": 19,
 "2023:physics:waves": 20,
 "2023:physics:work-energy-power": 24,
 "2024:chemistry:alcohols-phenols-ethers": 28,
 "2024:chemistry:aldehydes-ketones": 32,
 "2024:chemistry:amines": 21,
 "2024:chemistry:atomic-structure": 19,
 "2024:chemistry:basic-principles-of-organic-chemistry": 85,
 "2024:chemistry:biomolecules": 21,
 "2024:chemistry:chemical-bonding": 49,
 "2024:chemistry:chemical-kinetics": 20,
 "2024:chemistry:chemistry-in-everyday-life": 1,
 "2024:chemistry:coordination-compounds": 43,
 "2024:chemistry:d-and-f-block-elements": 35,
 "2024:chemistry:electrochemistry": 28,
 "2024:chemistry:equilibrium": 18,
 "2024:chemistry:haloalkanes": 27,
 "2024:chemistry:hydrocarbons": 18,
 "2024:chemistry:p-block-elements": 31,
 "2024:chemistry:periodic-table": 21,
 "2024:chemistry:redox-reactions": 16,
 "2024:chemistry:s-block-elements": 1,
 "2024:chemistry:salt-analysis": 18,
 "2024:chemistry:solutions": 17,
 "2024:chemistry:some-basic-concepts": 28,
 "2024:chemistry:states-of-matter": 1,
 "2024:chemistry:thermodynamics": 22,
 "2024:mathematics:application-of-derivatives": 24,
 "2024:mathematics:binomial-theorem": 24,
 "2024:mathematics:circles": 19,
 "2024:mathematics:complex-numbers": 41,
 "2024:mathematics:conic-sections": 31,
 "2024:mathematics:coordinate-geometry": 25,
 "2024:mathematics:differential-equations": 39,
 "2024:mathematics:integral-calculus": 73,
 "2024:mathematics:limits-continuity-differentiability": 44,
 "2024:mathematics:matrices-determinants": 40,
 "2024:mathematics:permutations-combinations": 21,
 "2024:mathematics:probability": 26,
 "2024:mathematics:sequences-series": 36,
 "2024:mathematics:sets-relations-functions": 38,
 "2024:mathematics:statistics": 14,
 "2024:mathematics:three-dimensional-geometry": 40,
 "2024:mathematics:trigonometry": 27,
 "2024:mathematics:vectors": 38,
 "2024:physics:atoms-and-nuclei": 41,
 "2024:physics:current-electricity": 47,
 "2024:physics:dual-nature-of-matter": 21,
 "2024:physics:electromagnetic-induction": 41,
 "2024:physics:electromagnetic-waves": 19,
 "2024:physics:electronic-devices": 22,
 "2024:physics:electrostatics": 46,
 "2024:physics:gravitation": 22,
 "2024:physics:kinematics": 34,
 "2024:physics:kinetic-theory": 20,
 "2024:physics:laws-of-motion": 43,
 "2024:physics:magnetic-effects-of-current": 37,
 "2024:physics:oscillations": 13,
 "2024:physics:properties-of-solids-and-liquids": 44,
 "2024:physics:ray-optics": 20,
 "2024:physics:rotational-motion": 23,
 "2024:physics:thermodynamics": 18,
 "2024:physics:units-and-measurements": 39,
 "2024:physics:wave-optics": 22,
 "2024:physics:waves": 10,
 "2024:physics:work-energy-power": 18,
 "2025:chemistry:alcohols-phenols-ethers": 9,
 "2025:chemistry:aldehydes-ketones": 25,
 "2025:chemistry:amines": 21,
 "2025:chemistry:atomic-structure": 20,
 "2025:chemistry:basic-principles-of-organic-chemistry": 48,
 "2025:chemistry:biomolecules": 21,
 "2025:chemistry:chemical-bonding": 22,
 "2025:chemistry:chemical-kinetics": 26,
 "2025:chemistry:coordination-compounds": 39,
 "2025:chemistry:d-and-f-block-elements": 21,
 "2025:chemistry:electrochemistry": 25,
 "2025:chemistry:equilibrium": 24,
 "2025:chemistry:haloalkanes": 18,
 "2025:chemistry:hydrocarbons": 20,
 "2025:chemistry:p-block-elements": 15,
 "2025:chemistry:periodic-table": 23,
 "2025:chemistry:redox-reactions": 6,
 "2025:chemistry:salt-analysis": 9,
 "2025:chemistry:solutions": 23,
 "2025:chemistry:some-basic-concepts": 28,
 "2025:chemistry:states-of-matter": 1,
 "2025:chemistry:thermodynamics": 31,
 "2025:mathematics:application-of-derivatives": 13,
 "2025:mathematics:binomial-theorem": 23,
 "2025:mathematics:circles": 10,
 "2025:mathematics:complex-numbers": 35,
 "2025:mathematics:conic-sections": 44,
 "2025:mathematics:coordinate-geometry": 19,
 "2025:mathematics:differential-equations": 21,
 "2025:mathematics:integral-calculus": 51,
 "2025:mathematics:limits-continuity-differentiability": 29,
 "2025:mathematics:matrices-determinants": 33,
 "2025:mathematics:permutations-combinations": 23,
 "2025:mathematics:probability": 22,
 "2025:mathematics:sequences-series": 27,
 "2025:mathematics:sets-relations-functions": 37,
 "2025:mathematics:statistics": 8,
 "2025:mathematics:three-dimensional-geometry": 35,
 "2025:mathematics:trigonometry": 23,
 "2025:mathematics:vectors": 22,
 "2025:physics:atoms-and-nuclei": 19,
 "2025:physics:current-electricity": 18,
 "2025:physics:dual-nature-of-matter": 21,
 "2025:physics:electromagnetic-induction": 19,
 "2025:physics:electromagnetic-waves": 12,
 "2025:physics:electronic-devices": 19,
 "2025:physics:electrostatics": 50,
 "2025:physics:gravitation": 12,
 "2025:physics:kinematics": 21,
 "2025:physics:kinetic-theory": 12,
 "2025:physics:laws-of-motion": 19,
 "2025:physics:magnetic-effects-of-current": 28,
 "2025:physics:oscillations": 10,
 "2025:physics:properties-of-solids-and-liquids": 44,
 "2025:physics:ray-optics": 42,
 "2025:physics:rotational-motion": 29,
 "2025:physics:thermodynamics": 23,
 "2025:physics:units-and-measurements": 32,
 "2025:physics:wave-optics": 20,
 "2025:physics:waves": 12,
 "2025:physics:work-energy-power": 13,
 "2026:chemistry:alcohols-phenols-ethers": 13,
 "2026:chemistry:aldehydes-ketones": 27,
 "2026:chemistry:amines": 27,
 "2026:chemistry:atomic-structure": 26,
 "2026:chemistry:basic-principles-of-organic-chemistry": 50,
 "2026:chemistry:biomolecules": 21,
 "2026:chemistry:chemical-bonding": 23,
 "2026:chemistry:chemical-kinetics": 27,
 "2026:chemistry:coordination-compounds": 36,
 "2026:chemistry:d-and-f-block-elements": 20,
 "2026:chemistry:electrochemistry": 20,
 "2026:chemistry:equilibrium": 27,
 "2026:chemistry:haloalkanes": 15,
 "2026:chemistry:hydrocarbons": 25,
 "2026:chemistry:p-block-elements": 18,
 "2026:chemistry:periodic-table": 18,
 "2026:chemistry:redox-reactions": 9,
 "2026:chemistry:salt-analysis": 10,
 "2026:chemistry:solutions": 23,
 "2026:chemistry:some-basic-concepts": 18,
 "2026:chemistry:thermodynamics": 22,
 "2026:mathematics:application-of-derivatives": 10,
 "2026:mathematics:binomial-theorem": 17,
 "2026:mathematics:circles": 15,
 "2026:mathematics:complex-numbers": 34,
 "2026:mathematics:conic-sections": 42,
 "2026:mathematics:coordinate-geometry": 14,
 "2026:mathematics:differential-equations": 22,
 "2026:mathematics:integral-calculus": 57,
 "2026:mathematics:limits-continuity-differentiability": 23,
 "2026:mathematics:matrices-determinants": 33,
 "2026:mathematics:permutations-combinations": 23,
 "2026:mathematics:probability": 19,
 "2026:mathematics:sequences-series": 33,
 "2026:mathematics:sets-relations-functions": 34,
 "2026:mathematics:statistics": 15,
 "2026:mathematics:three-dimensional-geometry": 32,
 "2026:mathematics:trigonometry": 28,
 "2026:mathematics:vectors": 24,
 "2026:physics:atoms-and-nuclei": 24,
 "2026:physics:current-electricity": 28,
 "2026:physics:dual-nature-of-matter": 16,
 "2026:physics:electromagnetic-induction": 29,
 "2026:physics:electromagnetic-waves": 17,
 "2026:physics:electronic-devices": 21,
 "2026:physics:electrostatics": 39,
 "2026:physics:gravitation": 10,
 "2026:physics:kinematics": 17,
 "2026:physics:kinetic-theory": 10,
 "2026:physics:laws-of-motion": 27,
 "2026:physics:magnetic-effects-of-current": 22,
 "2026:physics:oscillations": 14,
 "2026:physics:properties-of-solids-and-liquids": 42,
 "2026:physics:ray-optics": 35,
 "2026:physics:rotational-motion": 27,
 "2026:physics:thermodynamics": 20,
 "2026:physics:units-and-measurements": 33,
 "2026:physics:wave-optics": 23,
 "2026:physics:waves": 9,
 "2026:physics:work-energy-power": 12
}
