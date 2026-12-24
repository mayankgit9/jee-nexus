'use client'

// JEE NEXUS — UI language toggle (English / Hindi).
//
// Scope, honestly: this translates the app chrome — navigation, home,
// practice-setup and mock-test labels. Question, option, solution and
// chapter-name content stays English: the question bank has no Hindi
// fields (prisma Question.text is a single English string, no *_hi
// columns, no Devanagari in data/), and machine-translating 13,950
// questions is explicitly out of scope. If Hindi content columns are
// ever added, render them from the question components keyed on `lang`.
//
// Deliberately NOT next-intl routing: the app is a hash-routed SPA, so a
// locale segment would break every #/route. A tiny context + dictionary
// is the whole mechanism. Choice persists in localStorage ('nx.lang',
// same convention as 'nx.sidebar') and sets <html lang> for a11y/fonts.
// Devanagari glyphs come from the system font stack (see globals.css
// html[lang='hi']) — the vendored Geist/Space Grotesk are latin-only.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type Lang = 'en' | 'hi'

const STORAGE_KEY = 'nx.lang'

const en = {
  // ---- navigation / app shell ----
  'nav.study': 'Study',
  'nav.prepare': 'Prepare',
  'nav.communityGroup': 'Community',
  'nav.insights': 'Insights',
  'nav.home': 'Home',
  'nav.practice': 'Practice',
  'nav.pyqLibrary': 'PYQ Library',
  'nav.pyqPractice': 'PYQ Practice (CBT)',
  'nav.mockTests': 'Mock Tests',
  'nav.revision': "Today's Revision",
  'nav.notebook': 'Mistake Notebook',
  'nav.formulas': 'Formula Cards',
  'nav.studyPlanner': 'Study Planner',
  'nav.planner': 'Revision Planner',
  'nav.chatRooms': 'Chat Rooms',
  'nav.leaderboard': 'Leaderboard',
  'nav.peerRooms': 'Peer Mock Rooms',
  'nav.doubtSolver': 'Photo Doubt Solver',
  'nav.performance': 'Performance',
  'nav.bookmarks': 'Bookmarks',
  'nav.about': 'About',
  'nav.admin': 'Admin',
  'nav.chats': 'Chats',
  'nav.pyq': 'PYQ',
  'nav.more': 'More',
  'nav.search': 'Search',
  'nav.signIn': 'Sign in',
  'nav.signOut': 'Sign out',
  'nav.settings': 'Settings',
  'nav.profileStats': 'Profile & stats',
  'nav.adminConsole': 'Admin console',
  'nav.account': 'Account',
  'nav.collapse': 'Collapse',
  'nav.expand': 'Expand',
  'nav.pageNotFound': 'Page not found',
  'nav.goHome': 'Go home',
  'nav.footerTagline': 'Free JEE Main practice · {count}previous-year questions (2019–2026) with detailed solutions and true NTA-style CBT.',
  'nav.footerNote': 'Not affiliated with NTA · solutions are original and marked AI-generated until expert-verified',
  'nav.language': 'Language',
  'nav.questionsStayEnglish': 'UI language — questions stay in English',
  'nav.signedOut': 'Signed out',
  // ---- common ----
  'common.loading': 'Loading…',
  'common.retry': 'Retry',
  'common.clear': 'Clear',
  'common.subject': 'Subject',
  'common.subjects': 'Subjects',
  'common.chapters': 'Chapters',
  'common.years': 'Years',
  'common.difficulty': 'Difficulty',
  'common.questionType': 'Question type',
  'common.easy': 'Easy',
  'common.medium': 'Medium',
  'common.hard': 'Hard',
  'common.singleMcq': 'Single MCQ',
  'common.multiMcq': 'Multi MCQ',
  'common.numerical': 'Numerical',
  'common.optional': '(optional)',
  'common.questions': 'questions',
  'common.allSubjects': 'All subjects',
  'common.physics': 'Physics',
  'common.chemistry': 'Chemistry',
  'common.mathematics': 'Mathematics',
  'common.today': 'Today',
  'common.correct': 'correct',
  'common.wrong': 'wrong',
  'common.skipped': 'skipped',
  'common.latest': 'Latest',
  'common.viewAll': 'View all',
  'common.startTest': 'Start test',
  'common.back': 'Back',
  // ---- home ----
  'home.greetingNight': 'Good night',
  'home.greetingMorning': 'Good morning',
  'home.greetingAfternoon': 'Good afternoon',
  'home.greetingEvening': 'Good evening',
  'home.greetingWelcome': 'Welcome',
  'home.aspirant': 'aspirant',
  'home.heroTitleA': "Practice like it's",
  'home.heroTitleB': 'the real exam',
  'home.heroSubLoading': 'Previous-year questions with deeply detailed solutions, a true NTA-style CBT experience and a community of aspirants. No signup needed to practice.',
  'home.heroSubUser': '{total} previous-year questions · {chapters} chapters · {years} years of JEE Main. Pick up exactly where you left off.',
  'home.heroSubGuest': '{total} previous-year questions with deeply detailed solutions, a true NTA-style CBT experience and a community of aspirants. No signup needed to practice.',
  'home.startPractice': 'Start Practice',
  'home.dailyChallenge': 'Daily Challenge',
  'home.loadingBank': 'Loading question bank…',
  'home.yearsChapters': '{years} years · {chapters} chapters',
  'home.communityGroups': 'Community & study groups',
  'home.trueCbt': 'True NTA-style CBT',
  'home.continuePracticing': 'Continue practicing',
  'home.pickUpSession': 'Pick up your session',
  'home.startATest': 'Start a test',
  'home.ntaMock': 'NTA-style CBT mock',
  'home.dueNow': '{n} due now',
  'home.spacedRepetition': 'Spaced repetition',
  'home.savedMistakes': '{n} saved mistakes',
  'home.errorLog': 'Your error log',
  'home.recentPerformance': 'Recent performance',
  'home.accuracyAttempts': '{acc}% accuracy · {n} attempts',
  'home.signInTrends': 'Sign in to see trends',
  'home.questionsPracticed': 'Questions practiced',
  'home.uniqueQuestions': '{n} unique questions',
  'home.signInTrack': 'Sign in to track',
  'home.accuracy': 'Accuracy',
  'home.correctAnswers': '{n} correct answers',
  'home.dayStreak': 'Day streak',
  'home.activeToday': 'Active today — keep it burning',
  'home.playToday': 'Play today to extend it',
  'home.mockBest': 'Mock score best',
  'home.mocksAttempted': '{n} mocks attempted',
  'home.noMockYet': 'No mock attempts yet',
  'home.pyqBank': 'PYQ bank',
  'home.previousYearQuestions': 'previous-year questions',
  'home.yearsCovered': 'Years covered',
  'home.jeeSessions': 'JEE Main sessions',
  'home.fullSyllabus': 'full syllabus mapped',
  'home.yourStats': 'Your stats',
  'home.signInFree': 'Sign in free',
  'home.trackStats': 'Track accuracy, streaks & mock scores',
  'home.dailyConquered': 'Daily challenge conquered',
  'home.dailyReviewed': 'Daily challenge — reviewed',
  'home.dailyRevealed': 'Daily challenge — revealed',
  'home.aspirantsPlayed': '{n} aspirants have played today — one question, same for everyone',
  'home.oneQuestionDay': 'One question a day, same for every aspirant — keep the streak alive',
  'home.reviewAttempt': 'Review attempt',
  'home.attemptQotd': "Attempt today's QOTD",
  'home.dailyGoal': 'Daily goal',
  'home.goalSmashed': 'Goal smashed — anything more is bonus.',
  'home.moreToGoal': "{n} more questions to hit today's goal.",
  'home.dayStreakInline': 'day streak',
  'home.points': 'points',
  'home.goal': 'Goal:',
  'home.perDay': '{n}/day',
  'home.custom': 'Custom',
  'home.set': 'Set',
  'home.guestTracked': 'Tracked on this device as a guest — sign in to sync streaks and points everywhere.',
  'home.qotdArchive': 'Question of the day — last 7 days',
  'home.qotdPoints': '+12 pts correct · +3 attempt',
  'home.couldNotLoadArchive': 'Could not load the archive.',
  'home.noQuestion': 'No question',
  'home.missedDay': "Missed a day? Tap any past question to attempt it now — it still counts toward today's goal.",
  'home.chooseSubject': 'Choose your subject',
  'home.chaptersShare': '{n} chapters · {share}% of bank',
  'home.allAnalytics': 'All analytics',
  'home.focusWeak': 'Your weakest chapters right now — drill them to move the needle.',
  'home.focusPracticed': 'Your most-practiced chapters — keep the momentum going.',
  'home.noWeak': 'No weak chapters detected — solid coverage. Keep the streak alive.',
  'home.noAttemptsWeak': 'No attempts yet — your first session builds your weak-spot map.',
  'home.noAttemptsHistory': 'No attempts yet — your history will appear here after your first question.',
  'home.pyqSpotlightQuestions': '{n} questions · {year} session',
  // ---- practice ----
  'practice.unlimited': 'Unlimited practice',
  'practice.random': 'Random',
  'practice.practiceWord': 'Practice',
  'practice.configure': "Configure your session — questions you've attempted recently are automatically avoided.",
  'practice.sessionSetup': 'Session setup',
  'practice.chaptersOptional': '(optional — leave empty for all)',
  'practice.loadingYears': 'Loading years…',
  'practice.sessionLength': 'Session length',
  'practice.unlimitedDesc': "Unlimited — practice as many questions as you want. New questions stream in automatically; end the session whenever you're done.",
  'practice.revisionMode': 'Revision mode',
  'practice.revisionModeDesc': '— include questions I attempted in the last 14 days',
  'practice.startPracticing': 'Start practicing',
  'practice.preparing': 'Preparing…',
  'practice.surpriseMe': 'Surprise me — 1 random question',
  'practice.nextQuestion': 'Next question',
  'practice.loadingMore': 'Loading more…',
  'practice.sessionComplete': 'Session complete',
  'practice.dailyComplete': 'Daily challenge complete',
  'practice.couldNotLoadChallenge': "Could not load today's challenge",
  'practice.couldNotLoadQuestion': 'Could not load this question',
  'practice.checkConnection': 'Check your connection and try again.',
  'practice.mayBeRemoved': 'It may have been removed. Check your connection and try again.',
  'practice.backToNotebook': 'Back to notebook',
  'practice.unlimitedNote': 'Unlimited session — questions keep streaming in. End any time for your summary.',
  // ---- mock tests ----
  'mock.tests': 'Tests',
  'mock.testsSub': 'NTA-style computer based tests — question palette, mark for review, server-authoritative timer with auto-submit. Everything free.',
  'mock.createOwn': 'Create Your Own Test',
  'mock.createOwnDesc': 'Pick subjects, chapters, years and question count — or drill only your incorrect and bookmarked questions.',
  'mock.customCount': ' You have {n} custom tests.',
  'mock.pyqMocks': 'PYQ Mock Tests',
  'mock.pyqMocksDesc': 'Sit the real JEE Main papers from 2019–2026, every shift, in original order — 180 minutes, +4/−1.',
  'mock.pyqMocksSub': 'Real JEE Main papers, shift by shift — timed like the exam or self-paced',
  'mock.previousYearPapers': 'Previous Year Papers',
  'mock.noPapers': 'No papers available yet.',
  'mock.presetTests': 'Preset tests',
  'mock.scheduleMock': 'Schedule a mock',
  'mock.attemptHistory': 'Attempt history',
  'mock.noAttemptsYet': 'No exam attempts yet.',
  'mock.noFullMock': 'No full-length mock yet — generate one from the live PYQ bank (fresh question mix every time you create a new one).',
  'mock.generateFull': 'Generate full-length mock',
  'mock.generating': 'Generating…',
  'mock.questionsMinutes': '{q} questions · {m} minutes · +4/−1 marking',
  'mock.reattempt': 'Re-attempt',
  'mock.viewResult': 'view result →',
  'mock.paused': 'paused',
  'mock.resume': 'Resume',
  'mock.continue': 'Continue',
  'mock.inProgress': 'in progress',
  'mock.pausedClock': 'paused — clock frozen',
  'doubt.hud': 'AI Doubt Solver',
  'doubt.title': 'Photo doubt solver',
  'doubt.sub': 'Snap a photo of any Physics, Chemistry or Maths question — Gemini reads it and solves it step by step with your own API key. The photo is never stored.',
  'doubt.keyNoteA': 'This uses ',
  'doubt.keyNoteStrong': 'your own Gemini API key',
  'doubt.keyNoteB': ' — paste it once in Settings (free from Google AI Studio) and it stays encrypted on this device.',
  'doubt.addKey': 'Add key in Settings',
  'doubt.inTest': 'You are giving a test right now — the doubt solver is off until you submit.',
  'doubt.upload': 'Upload or take a photo',
  'doubt.uploadHint': 'Printed, handwritten or screenshot — crop tight to one question, straight-on and well lit.',
  'doubt.specific': 'Anything specific? (optional)',
  'doubt.specificPlaceholder': 'e.g. "Solve Q.14 only" or "Check my working — where did I go wrong?"',
  'doubt.fullSolution': 'Full solution',
  'doubt.hintOnly': 'Hint only',
  'doubt.stop': 'Stop',
  'doubt.solveAgain': 'Solve again',
  'doubt.getHint': 'Get a hint',
  'doubt.solve': 'Solve step by step',
  'doubt.differentPhoto': 'Use a different photo',
  'doubt.reading': 'Reading your photo and solving…',
  'doubt.answerPlaceholder': 'Your step-by-step solution will appear here — starting with the question exactly as Gemini read it, so you can spot any misread before trusting the answer.',
  'doubt.removePhoto': 'Remove photo',
  'doubt.uploadedAlt': 'Uploaded question',
} as const

export type I18nKey = keyof typeof en

const hi: Record<I18nKey, string> = {
  'nav.study': 'पढ़ाई',
  'nav.prepare': 'तैयारी',
  'nav.communityGroup': 'समुदाय',
  'nav.insights': 'विश्लेषण',
  'nav.home': 'होम',
  'nav.practice': 'अभ्यास',
  'nav.pyqLibrary': 'PYQ लाइब्रेरी',
  'nav.pyqPractice': 'PYQ अभ्यास (CBT)',
  'nav.mockTests': 'मॉक टेस्ट',
  'nav.revision': 'आज का रिवीजन',
  'nav.notebook': 'गलती नोटबुक',
  'nav.formulas': 'फ़ॉर्मूला कार्ड',
  'nav.studyPlanner': 'अध्ययन योजना',
  'nav.planner': 'रिवीजन योजना',
  'nav.chatRooms': 'चैट रूम',
  'nav.leaderboard': 'लीडरबोर्ड',
  'nav.peerRooms': 'पीयर मॉक रूम',
  'nav.doubtSolver': 'फ़ोटो डाउट सॉल्वर',
  'nav.performance': 'प्रदर्शन',
  'nav.bookmarks': 'बुकमार्क',
  'nav.about': 'परिचय',
  'nav.admin': 'एडमिन',
  'nav.chats': 'चैट',
  'nav.pyq': 'PYQ',
  'nav.more': 'और',
  'nav.search': 'खोजें',
  'nav.signIn': 'साइन इन करें',
  'nav.signOut': 'साइन आउट करें',
  'nav.settings': 'सेटिंग्स',
  'nav.profileStats': 'प्रोफ़ाइल और आँकड़े',
  'nav.adminConsole': 'एडमिन कंसोल',
  'nav.account': 'खाता',
  'nav.collapse': 'समेटें',
  'nav.expand': 'फैलाएँ',
  'nav.pageNotFound': 'पेज नहीं मिला',
  'nav.goHome': 'होम पर जाएँ',
  'nav.footerTagline': 'मुफ़्त JEE Main अभ्यास · {count}पिछले वर्षों के प्रश्न (2019–2026), विस्तृत हल और असली NTA-शैली CBT के साथ।',
  'nav.footerNote': 'NTA से संबद्ध नहीं · हल मौलिक हैं और विशेषज्ञ-जाँच तक AI-जनित के रूप में चिह्नित हैं',
  'nav.language': 'भाषा',
  'nav.questionsStayEnglish': 'UI भाषा — प्रश्न अंग्रेज़ी में ही रहेंगे',
  'nav.signedOut': 'साइन आउट हो गया',
  'common.loading': 'लोड हो रहा है…',
  'common.retry': 'फिर कोशिश करें',
  'common.clear': 'साफ़ करें',
  'common.subject': 'विषय',
  'common.subjects': 'विषय',
  'common.chapters': 'अध्याय',
  'common.years': 'वर्ष',
  'common.difficulty': 'कठिनाई',
  'common.questionType': 'प्रश्न का प्रकार',
  'common.easy': 'आसान',
  'common.medium': 'मध्यम',
  'common.hard': 'कठिन',
  'common.singleMcq': 'एकल MCQ',
  'common.multiMcq': 'बहु MCQ',
  'common.numerical': 'संख्यात्मक',
  'common.optional': '(वैकल्पिक)',
  'common.questions': 'प्रश्न',
  'common.allSubjects': 'सभी विषय',
  'common.physics': 'भौतिकी',
  'common.chemistry': 'रसायन विज्ञान',
  'common.mathematics': 'गणित',
  'common.today': 'आज',
  'common.correct': 'सही',
  'common.wrong': 'गलत',
  'common.skipped': 'छोड़ा गया',
  'common.latest': 'नवीनतम',
  'common.viewAll': 'सभी देखें',
  'common.startTest': 'टेस्ट शुरू करें',
  'common.back': 'वापस',
  'home.greetingNight': 'शुभ रात्रि',
  'home.greetingMorning': 'सुप्रभात',
  'home.greetingAfternoon': 'नमस्कार',
  'home.greetingEvening': 'शुभ संध्या',
  'home.greetingWelcome': 'स्वागत है',
  'home.aspirant': 'अभ्यर्थी',
  'home.heroTitleA': 'ऐसे अभ्यास करें जैसे',
  'home.heroTitleB': 'असली परीक्षा हो',
  'home.heroSubLoading': 'पिछले वर्षों के प्रश्न, गहराई से समझाए गए हल, असली NTA-शैली CBT अनुभव और अभ्यर्थियों का समुदाय। अभ्यास के लिए साइनअप ज़रूरी नहीं।',
  'home.heroSubUser': '{total} पिछले वर्षों के प्रश्न · {chapters} अध्याय · JEE Main के {years} वर्ष। वहीं से आगे बढ़ें जहाँ छोड़ा था।',
  'home.heroSubGuest': '{total} पिछले वर्षों के प्रश्न, गहराई से समझाए गए हल, असली NTA-शैली CBT अनुभव और अभ्यर्थियों का समुदाय। अभ्यास के लिए साइनअप ज़रूरी नहीं।',
  'home.startPractice': 'अभ्यास शुरू करें',
  'home.dailyChallenge': 'दैनिक चुनौती',
  'home.loadingBank': 'प्रश्न बैंक लोड हो रहा है…',
  'home.yearsChapters': '{years} वर्ष · {chapters} अध्याय',
  'home.communityGroups': 'समुदाय और अध्ययन समूह',
  'home.trueCbt': 'असली NTA-शैली CBT',
  'home.continuePracticing': 'अभ्यास जारी रखें',
  'home.pickUpSession': 'अपना सत्र आगे बढ़ाएँ',
  'home.startATest': 'टेस्ट शुरू करें',
  'home.ntaMock': 'NTA-शैली CBT मॉक',
  'home.dueNow': '{n} अभी बाकी हैं',
  'home.spacedRepetition': 'अंतराल दोहराव',
  'home.savedMistakes': '{n} सहेजी गई गलतियाँ',
  'home.errorLog': 'आपकी गलती सूची',
  'home.recentPerformance': 'हाल का प्रदर्शन',
  'home.accuracyAttempts': '{acc}% सटीकता · {n} प्रयास',
  'home.signInTrends': 'रुझान देखने के लिए साइन इन करें',
  'home.questionsPracticed': 'अभ्यास किए गए प्रश्न',
  'home.uniqueQuestions': '{n} अलग-अलग प्रश्न',
  'home.signInTrack': 'ट्रैक करने के लिए साइन इन करें',
  'home.accuracy': 'सटीकता',
  'home.correctAnswers': '{n} सही उत्तर',
  'home.dayStreak': 'दिनों की लड़ी',
  'home.activeToday': 'आज सक्रिय — इसे बनाए रखें',
  'home.playToday': 'बढ़ाने के लिए आज खेलें',
  'home.mockBest': 'सर्वश्रेष्ठ मॉक स्कोर',
  'home.mocksAttempted': '{n} मॉक दिए गए',
  'home.noMockYet': 'अभी तक कोई मॉक नहीं दिया',
  'home.pyqBank': 'PYQ बैंक',
  'home.previousYearQuestions': 'पिछले वर्षों के प्रश्न',
  'home.yearsCovered': 'शामिल वर्ष',
  'home.jeeSessions': 'JEE Main सत्र',
  'home.fullSyllabus': 'पूरा पाठ्यक्रम शामिल',
  'home.yourStats': 'आपके आँकड़े',
  'home.signInFree': 'मुफ़्त साइन इन करें',
  'home.trackStats': 'सटीकता, लड़ी और मॉक स्कोर ट्रैक करें',
  'home.dailyConquered': 'दैनिक चुनौती पूरी की',
  'home.dailyReviewed': 'दैनिक चुनौती — समीक्षा की गई',
  'home.dailyRevealed': 'दैनिक चुनौती — उत्तर देखा गया',
  'home.aspirantsPlayed': '{n} अभ्यर्थियों ने आज खेला है — एक ही प्रश्न, सबके लिए समान',
  'home.oneQuestionDay': 'रोज़ एक प्रश्न, हर अभ्यर्थी के लिए समान — लड़ी बनाए रखें',
  'home.reviewAttempt': 'प्रयास देखें',
  'home.attemptQotd': 'आज का प्रश्न हल करें',
  'home.dailyGoal': 'दैनिक लक्ष्य',
  'home.goalSmashed': 'लक्ष्य पूरा — इससे ज़्यादा बोनस है।',
  'home.moreToGoal': 'आज के लक्ष्य तक {n} प्रश्न और।',
  'home.dayStreakInline': 'दिनों की लड़ी',
  'home.points': 'अंक',
  'home.goal': 'लक्ष्य:',
  'home.perDay': '{n}/दिन',
  'home.custom': 'अपना',
  'home.set': 'तय करें',
  'home.guestTracked': 'मेहमान के रूप में इस डिवाइस पर ट्रैक हो रहा है — लड़ी और अंक हर जगह सिंक करने के लिए साइन इन करें।',
  'home.qotdArchive': 'आज का प्रश्न — पिछले 7 दिन',
  'home.qotdPoints': 'सही पर +12 अंक · प्रयास पर +3',
  'home.couldNotLoadArchive': 'पुराने प्रश्न लोड नहीं हो सके।',
  'home.noQuestion': 'कोई प्रश्न नहीं',
  'home.missedDay': 'कोई दिन छूट गया? किसी पुराने प्रश्न को अभी हल करें — वह आज के लक्ष्य में गिना जाएगा।',
  'home.chooseSubject': 'अपना विषय चुनें',
  'home.chaptersShare': '{n} अध्याय · बैंक का {share}%',
  'home.allAnalytics': 'पूरा विश्लेषण',
  'home.focusWeak': 'आपके सबसे कमज़ोर अध्याय — इन्हें सुधारने से सबसे ज़्यादा फ़ायदा होगा।',
  'home.focusPracticed': 'आपके सबसे ज़्यादा अभ्यास किए गए अध्याय — गति बनाए रखें।',
  'home.noWeak': 'कोई कमज़ोर अध्याय नहीं मिला — तैयारी मज़बूत है। लड़ी बनाए रखें।',
  'home.noAttemptsWeak': 'अभी कोई प्रयास नहीं — पहला सत्र आपकी कमज़ोरी का नक्शा बनाएगा।',
  'home.noAttemptsHistory': 'अभी कोई प्रयास नहीं — आपके पहले प्रश्न के बाद इतिहास यहाँ दिखेगा।',
  'home.pyqSpotlightQuestions': '{n} प्रश्न · {year} सत्र',
  'practice.unlimited': 'असीमित अभ्यास',
  'practice.random': 'रैंडम',
  'practice.practiceWord': 'अभ्यास',
  'practice.configure': 'अपना सत्र तय करें — हाल में किए गए प्रश्न अपने आप छूट जाएँगे।',
  'practice.sessionSetup': 'सत्र सेटअप',
  'practice.chaptersOptional': '(वैकल्पिक — सभी के लिए खाली छोड़ें)',
  'practice.loadingYears': 'वर्ष लोड हो रहे हैं…',
  'practice.sessionLength': 'सत्र की लंबाई',
  'practice.unlimitedDesc': 'असीमित — जितने चाहें उतने प्रश्न हल करें। नए प्रश्न अपने आप आते रहेंगे; जब मन हो सत्र समाप्त करें।',
  'practice.revisionMode': 'रिवीजन मोड',
  'practice.revisionModeDesc': '— पिछले 14 दिनों में किए गए प्रश्न भी शामिल करें',
  'practice.startPracticing': 'अभ्यास शुरू करें',
  'practice.preparing': 'तैयारी हो रही है…',
  'practice.surpriseMe': 'चौंका दें — 1 रैंडम प्रश्न',
  'practice.nextQuestion': 'अगला प्रश्न',
  'practice.loadingMore': 'और लोड हो रहे हैं…',
  'practice.sessionComplete': 'सत्र पूरा हुआ',
  'practice.dailyComplete': 'दैनिक चुनौती पूरी हुई',
  'practice.couldNotLoadChallenge': 'आज की चुनौती लोड नहीं हो सकी',
  'practice.couldNotLoadQuestion': 'यह प्रश्न लोड नहीं हो सका',
  'practice.checkConnection': 'अपना कनेक्शन जाँचकर फिर कोशिश करें।',
  'practice.mayBeRemoved': 'शायद यह हटा दिया गया है। कनेक्शन जाँचकर फिर कोशिश करें।',
  'practice.backToNotebook': 'नोटबुक पर वापस जाएँ',
  'practice.unlimitedNote': 'असीमित सत्र — प्रश्न आते रहेंगे। सारांश के लिए कभी भी समाप्त करें।',
  'mock.tests': 'टेस्ट',
  'mock.testsSub': 'NTA-शैली कंप्यूटर आधारित टेस्ट — प्रश्न पैलेट, समीक्षा के लिए चिह्न, ऑटो-सबमिट वाला सर्वर टाइमर। सब कुछ मुफ़्त।',
  'mock.createOwn': 'अपना टेस्ट बनाएँ',
  'mock.createOwnDesc': 'विषय, अध्याय, वर्ष और प्रश्नों की संख्या चुनें — या केवल अपने गलत और बुकमार्क किए प्रश्नों का अभ्यास करें।',
  'mock.customCount': ' आपके {n} कस्टम टेस्ट हैं।',
  'mock.pyqMocks': 'PYQ मॉक टेस्ट',
  'mock.pyqMocksDesc': '2019–2026 के असली JEE Main पेपर दें, हर शिफ्ट, मूल क्रम में — 180 मिनट, +4/−1।',
  'mock.pyqMocksSub': 'असली JEE Main पेपर, शिफ्ट दर शिफ्ट — परीक्षा की तरह समयबद्ध या अपनी गति से',
  'mock.previousYearPapers': 'पिछले वर्षों के पेपर',
  'mock.noPapers': 'अभी कोई पेपर उपलब्ध नहीं है।',
  'mock.presetTests': 'तैयार टेस्ट',
  'mock.scheduleMock': 'मॉक तय करें',
  'mock.attemptHistory': 'प्रयास इतिहास',
  'mock.noAttemptsYet': 'अभी तक कोई परीक्षा प्रयास नहीं।',
  'mock.noFullMock': 'अभी कोई पूर्ण मॉक नहीं है — लाइव PYQ बैंक से एक बनाएँ (हर बार नया प्रश्न मिश्रण)।',
  'mock.generateFull': 'पूर्ण मॉक बनाएँ',
  'mock.generating': 'बनाया जा रहा है…',
  'mock.questionsMinutes': '{q} प्रश्न · {m} मिनट · +4/−1 अंकन',
  'mock.reattempt': 'फिर से दें',
  'mock.viewResult': 'परिणाम देखें →',
  'mock.paused': 'रुका हुआ',
  'mock.resume': 'जारी रखें',
  'mock.continue': 'आगे बढ़ें',
  'mock.inProgress': 'चल रहा है',
  'mock.pausedClock': 'रुका हुआ — घड़ी थमी है',
  'doubt.hud': 'AI डाउट सॉल्वर',
  'doubt.title': 'फ़ोटो डाउट सॉल्वर',
  'doubt.sub': 'भौतिकी, रसायन विज्ञान या गणित के किसी भी प्रश्न की फ़ोटो लें — Gemini उसे पढ़कर आपकी अपनी API key से चरण-दर-चरण हल करेगा। फ़ोटो कभी सहेजी नहीं जाती।',
  'doubt.keyNoteA': 'यह ',
  'doubt.keyNoteStrong': 'आपकी अपनी Gemini API key',
  'doubt.keyNoteB': ' का उपयोग करता है — इसे एक बार Settings में डालें (Google AI Studio से मुफ़्त) और यह इस डिवाइस पर एन्क्रिप्टेड रहेगी।',
  'doubt.addKey': 'Settings में key जोड़ें',
  'doubt.inTest': 'आप अभी टेस्ट दे रहे हैं — सबमिट करने तक डाउट सॉल्वर बंद रहेगा।',
  'doubt.upload': 'फ़ोटो अपलोड करें या लें',
  'doubt.uploadHint': 'छपा हुआ, हस्तलिखित या स्क्रीनशॉट — एक प्रश्न तक सीमित रखें, सीधे कोण से और अच्छी रोशनी में लें।',
  'doubt.specific': 'कुछ खास? (वैकल्पिक)',
  'doubt.specificPlaceholder': 'जैसे "केवल प्रश्न 14 हल करें" या "मेरा हल जाँचें — मैं कहाँ गलत हुआ?"',
  'doubt.fullSolution': 'पूरा हल',
  'doubt.hintOnly': 'केवल संकेत',
  'doubt.stop': 'रोकें',
  'doubt.solveAgain': 'फिर से हल करें',
  'doubt.getHint': 'संकेत लें',
  'doubt.solve': 'चरण-दर-चरण हल करें',
  'doubt.differentPhoto': 'दूसरी फ़ोटो उपयोग करें',
  'doubt.reading': 'आपकी फ़ोटो पढ़कर हल कर रहे हैं…',
  'doubt.answerPlaceholder': 'आपका चरण-दर-चरण हल यहाँ दिखेगा — शुरुआत में प्रश्न ठीक वैसा जैसा Gemini ने पढ़ा, ताकि उत्तर पर भरोसा करने से पहले कोई गलत पढ़ाई पकड़ सकें।',
  'doubt.removePhoto': 'फ़ोटो हटाएँ',
  'doubt.uploadedAlt': 'अपलोड किया गया प्रश्न',
}

const DICTS: Record<Lang, Record<I18nKey, string>> = { en, hi }

export type TFunction = (key: I18nKey, vars?: Record<string, string | number>) => string

function translate(lang: Lang, key: I18nKey, vars?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

interface LanguageContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFunction
  /** Localize a taxonomy subject name (Physics/Chemistry/Mathematics); anything else passes through. */
  subjectName: (name: string) => string
}

// Default (no provider — e.g. render-check page) is plain English, never a crash.
const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key, vars) => translate('en', key, vars),
  subjectName: (name) => name,
})

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Start 'en' so first paint matches SSR; the stored choice applies on mount
  // (same pattern as the sidebar-collapse preference in page.tsx).
  const [lang, setLangState] = useState<Lang>('en')

  useEffect(() => {
    try {
      const v = window.localStorage.getItem(STORAGE_KEY)
      if (v === 'hi' || v === 'en') setLangState(v)
    } catch { /* private mode — session-only language */ }
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang === 'hi' ? 'hi' : 'en'
  }, [lang])

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try { window.localStorage.setItem(STORAGE_KEY, next) } catch { /* noop */ }
  }, [])

  const value = useMemo<LanguageContextValue>(() => ({
    lang,
    setLang,
    t: (key, vars) => translate(lang, key, vars),
    subjectName: (name) => {
      const k = name.trim().toLowerCase()
      if (k === 'physics') return translate(lang, 'common.physics')
      if (k === 'chemistry') return translate(lang, 'common.chemistry')
      if (k === 'mathematics' || k === 'maths' || k === 'math') return translate(lang, 'common.mathematics')
      return name
    },
  }), [lang, setLang])

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext)
}

/** EN | हिंदी pill for the app header. */
export function LanguageToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useLanguage()
  const options: { value: Lang; label: string }[] = [
    { value: 'en', label: 'EN' },
    { value: 'hi', label: 'हिंदी' },
  ]
  return (
    <div
      role="group"
      aria-label={t('nav.language')}
      title={t('nav.questionsStayEnglish')}
      className={cn(
        'flex h-10 shrink-0 items-center gap-0.5 rounded-full border border-border/70 bg-card/60 p-0.5 text-[11px] min-[420px]:p-1 min-[420px]:text-[12px] font-semibold backdrop-blur transition-all duration-200 hover:border-primary/40',
        className
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => setLang(o.value)}
          aria-pressed={lang === o.value}
          lang={o.value === 'hi' ? 'hi' : 'en'}
          className={cn(
            'flex h-8 min-w-7 items-center justify-center rounded-full px-1.5 outline-none min-[420px]:min-w-9 min-[420px]:px-2 transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-95 motion-reduce:transition-none',
            lang === o.value
              ? 'bg-gradient-to-r from-primary to-chart-2 text-white shadow-[0_8px_20px_-8px_var(--primary)]'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
