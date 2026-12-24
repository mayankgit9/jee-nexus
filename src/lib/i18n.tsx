'use client'

// JEE NEXUS — UI language toggle (English / Hinglish — Roman script only, no Hindi/Devanagari).
//
// Scope: app chrome only (nav, home, practice/mock labels). Questions stay English.
// Stored legacy 'hi' migrates to 'hinglish' on load; English is the default.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type Lang = 'en' | 'hinglish'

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

const hinglish: Record<I18nKey, string> = {
  "nav.study": "Padhai",
  "nav.prepare": "Taiyaari",
  "nav.communityGroup": "Community",
  "nav.insights": "Insights",
  "nav.home": "Home",
  "nav.practice": "Practice karo",
  "nav.pyqLibrary": "PYQ Library",
  "nav.pyqPractice": "PYQ Practice (CBT)",
  "nav.mockTests": "Mock Tests do",
  "nav.revision": "Aaj ka Revision",
  "nav.notebook": "Galti Notebook",
  "nav.formulas": "Formula Cards",
  "nav.studyPlanner": "Study Planner",
  "nav.planner": "Revision Planner",
  "nav.chatRooms": "Chat Rooms",
  "nav.leaderboard": "Leaderboard",
  "nav.peerRooms": "Peer Mock Rooms",
  "nav.doubtSolver": "Photo Doubt Solver",
  "nav.performance": "Performance",
  "nav.bookmarks": "Bookmarks",
  "nav.about": "About",
  "nav.admin": "Admin",
  "nav.chats": "Chats",
  "nav.pyq": "PYQ",
  "nav.more": "Aur dekho",
  "nav.search": "Search karo",
  "nav.signIn": "Sign in karo",
  "nav.signOut": "Sign out karo",
  "nav.settings": "Settings",
  "nav.profileStats": "Profile aur stats",
  "nav.adminConsole": "Admin console",
  "nav.account": "Account",
  "nav.collapse": "Band karo",
  "nav.expand": "Kholo",
  "nav.pageNotFound": "Page nahi mila",
  "nav.goHome": "Home par jao",
  "nav.footerTagline": "Free JEE Main practice karo · {count}previous-year questions (2019–2026), detailed solutions aur true NTA-style CBT ke saath.",
  "nav.footerNote": "NTA se affiliated nahi hai · solutions original hain aur expert-verify hone tak AI-generated marked hain",
  "nav.language": "Language",
  "nav.questionsStayEnglish": "UI language — questions English mein hi rahenge",
  "nav.signedOut": "Sign out ho gaya",
  "common.loading": "Load ho raha hai…",
  "common.retry": "Phir try karo",
  "common.clear": "Clear karo",
  "common.subject": "Subject",
  "common.subjects": "Subjects",
  "common.chapters": "Chapters",
  "common.years": "Years",
  "common.difficulty": "Difficulty",
  "common.questionType": "Question type",
  "common.easy": "Easy",
  "common.medium": "Medium",
  "common.hard": "Hard",
  "common.singleMcq": "Single MCQ",
  "common.multiMcq": "Multi MCQ",
  "common.numerical": "Numerical",
  "common.optional": "(optional)",
  "common.questions": "questions",
  "common.allSubjects": "Saare subjects",
  "common.physics": "Physics",
  "common.chemistry": "Chemistry",
  "common.mathematics": "Maths",
  "common.today": "Aaj",
  "common.correct": "sahi",
  "common.wrong": "galat",
  "common.skipped": "skip kiya",
  "common.latest": "Latest",
  "common.viewAll": "Sab dekho",
  "common.startTest": "Test start karo",
  "common.back": "Wapas jao",
  "home.greetingNight": "Good night",
  "home.greetingMorning": "Good morning",
  "home.greetingAfternoon": "Good afternoon",
  "home.greetingEvening": "Good evening",
  "home.greetingWelcome": "Welcome",
  "home.aspirant": "aspirant",
  "home.heroTitleA": "Aise practice karo jaise",
  "home.heroTitleB": "real exam ho",
  "home.heroSubLoading": "Previous-year questions, detailed solutions, true NTA-style CBT aur aspirants ki community. Practice ke liye signup nahi chahiye.",
  "home.heroSubUser": "{total} previous-year questions · {chapters} chapters · JEE Main ke {years} saal. Jahan chhoda tha, wahin se continue karo.",
  "home.heroSubGuest": "{total} previous-year questions, detailed solutions, true NTA-style CBT aur aspirants ki community. Practice ke liye signup nahi chahiye.",
  "home.startPractice": "Practice start karo",
  "home.dailyChallenge": "Daily Challenge",
  "home.loadingBank": "Question bank load ho raha hai…",
  "home.yearsChapters": "{years} saal · {chapters} chapters",
  "home.communityGroups": "Community aur study groups",
  "home.trueCbt": "True NTA-style CBT",
  "home.continuePracticing": "Practice continue karo",
  "home.pickUpSession": "Apna session aage badhao",
  "home.startATest": "Test start karo",
  "home.ntaMock": "NTA-style CBT mock",
  "home.dueNow": "{n} abhi due hain",
  "home.spacedRepetition": "Spaced repetition",
  "home.savedMistakes": "{n} saved galtiyan",
  "home.errorLog": "Tumhara error log",
  "home.recentPerformance": "Recent performance",
  "home.accuracyAttempts": "{acc}% accuracy · {n} attempts",
  "home.signInTrends": "Trends dekhne ke liye sign in karo",
  "home.questionsPracticed": "Practice kiye questions",
  "home.uniqueQuestions": "{n} unique questions",
  "home.signInTrack": "Track karne ke liye sign in karo",
  "home.accuracy": "Accuracy",
  "home.correctAnswers": "{n} sahi answers",
  "home.dayStreak": "Day streak",
  "home.activeToday": "Aaj active ho — streak banaye rakho",
  "home.playToday": "Streak badhane ke liye aaj khelo",
  "home.mockBest": "Best mock score",
  "home.mocksAttempted": "{n} mocks diye",
  "home.noMockYet": "Abhi koi mock nahi diya",
  "home.pyqBank": "PYQ bank",
  "home.previousYearQuestions": "previous-year questions",
  "home.yearsCovered": "Years covered",
  "home.jeeSessions": "JEE Main sessions",
  "home.fullSyllabus": "poora syllabus mapped hai",
  "home.yourStats": "Tumhare stats",
  "home.signInFree": "Free sign in karo",
  "home.trackStats": "Accuracy, streaks aur mock scores track karo",
  "home.dailyConquered": "Daily challenge complete kar liya",
  "home.dailyReviewed": "Daily challenge — review kiya",
  "home.dailyRevealed": "Daily challenge — answer dekha",
  "home.aspirantsPlayed": "{n} aspirants ne aaj khela hai — ek hi question, sabke liye same",
  "home.oneQuestionDay": "Roz ek question, har aspirant ke liye same — streak banaye rakho",
  "home.reviewAttempt": "Attempt review karo",
  "home.attemptQotd": "Aaj ka QOTD attempt karo",
  "home.dailyGoal": "Daily goal",
  "home.goalSmashed": "Goal complete — isse zyada bonus hai.",
  "home.moreToGoal": "Aaj ke goal tak {n} questions aur.",
  "home.dayStreakInline": "day streak",
  "home.points": "points",
  "home.goal": "Goal:",
  "home.perDay": "{n}/din",
  "home.custom": "Custom",
  "home.set": "Set karo",
  "home.guestTracked": "Guest ke roop mein is device par track ho raha hai — streaks aur points har jagah sync karne ke liye sign in karo.",
  "home.qotdArchive": "Question of the day — pichhle 7 din",
  "home.qotdPoints": "+12 pts sahi · +3 attempt",
  "home.couldNotLoadArchive": "Archive load nahi ho paya.",
  "home.noQuestion": "Koi question nahi",
  "home.missedDay": "Ek din miss ho gaya? Koi purana question abhi attempt karo — woh aaj ke goal mein count hoga.",
  "home.chooseSubject": "Apna subject choose karo",
  "home.chaptersShare": "{n} chapters · bank ka {share}%",
  "home.allAnalytics": "Saari analytics dekho",
  "home.focusWeak": "Tumhare sabse weak chapters — inhe drill karo, sabse zyada fayda hoga.",
  "home.focusPracticed": "Tumhare sabse zyada practice kiye chapters — momentum banaye rakho.",
  "home.noWeak": "Koi weak chapter nahi mila — solid coverage hai. Streak banaye rakho.",
  "home.noAttemptsWeak": "Abhi koi attempt nahi — tumhara pehla session weak-spot map banayega.",
  "home.noAttemptsHistory": "Abhi koi attempt nahi — pehle question ke baad history yahan dikhegi.",
  "home.pyqSpotlightQuestions": "{n} questions · {year} session",
  "practice.unlimited": "Unlimited practice karo",
  "practice.random": "Random",
  "practice.practiceWord": "Practice karo",
  "practice.configure": "Apna session configure karo — recently attempt kiye questions automatically avoid honge.",
  "practice.sessionSetup": "Session setup",
  "practice.chaptersOptional": "(optional — sabke liye khaali chhodo)",
  "practice.loadingYears": "Years load ho rahe hain…",
  "practice.sessionLength": "Session length",
  "practice.unlimitedDesc": "Unlimited — jitne chaaho utne questions practice karo. Naye questions automatically aate rahenge; jab done ho, session end kar do.",
  "practice.revisionMode": "Revision mode",
  "practice.revisionModeDesc": "— pichhle 14 din mein attempt kiye questions bhi include karo",
  "practice.startPracticing": "Practice start karo",
  "practice.preparing": "Taiyaar ho raha hai…",
  "practice.surpriseMe": "Surprise karo — 1 random question",
  "practice.nextQuestion": "Agla question",
  "practice.loadingMore": "Aur load ho rahe hain…",
  "practice.sessionComplete": "Session complete ho gaya",
  "practice.dailyComplete": "Daily challenge complete ho gaya",
  "practice.couldNotLoadChallenge": "Aaj ka challenge load nahi ho paya",
  "practice.couldNotLoadQuestion": "Ye question load nahi ho paya",
  "practice.checkConnection": "Apna connection check karke phir try karo.",
  "practice.mayBeRemoved": "Shayad ye remove ho gaya hai. Connection check karke phir try karo.",
  "practice.backToNotebook": "Notebook par wapas jao",
  "practice.unlimitedNote": "Unlimited session — questions aate rahenge. Summary ke liye kabhi bhi end karo.",
  "mock.tests": "Tests",
  "mock.testsSub": "NTA-style computer based tests — question palette, mark for review, auto-submit wala server timer. Sab kuch free hai.",
  "mock.createOwn": "Apna Test Banao",
  "mock.createOwnDesc": "Subjects, chapters, years aur question count choose karo — ya sirf apne incorrect aur bookmarked questions drill karo.",
  "mock.customCount": " Tumhare {n} custom tests hain.",
  "mock.pyqMocks": "PYQ Mock Tests",
  "mock.pyqMocksDesc": "2019–2026 ke real JEE Main papers do, har shift, original order mein — 180 minutes, +4/−1.",
  "mock.pyqMocksSub": "Real JEE Main papers, shift by shift — exam jaise timed ya apni pace par",
  "mock.previousYearPapers": "Previous Year Papers",
  "mock.noPapers": "Abhi koi paper available nahi hai.",
  "mock.presetTests": "Preset tests",
  "mock.scheduleMock": "Mock schedule karo",
  "mock.attemptHistory": "Attempt history",
  "mock.noAttemptsYet": "Abhi koi exam attempt nahi.",
  "mock.noFullMock": "Abhi koi full-length mock nahi — live PYQ bank se ek generate karo (har baar fresh question mix).",
  "mock.generateFull": "Full-length mock generate karo",
  "mock.generating": "Generate ho raha hai…",
  "mock.questionsMinutes": "{q} questions · {m} minutes · +4/−1 marking",
  "mock.reattempt": "Phir se attempt karo",
  "mock.viewResult": "result dekho →",
  "mock.paused": "paused hai",
  "mock.resume": "Resume karo",
  "mock.continue": "Continue karo",
  "mock.inProgress": "chal raha hai",
  "mock.pausedClock": "paused hai — clock ruka hai",
  "doubt.hud": "AI Doubt Solver",
  "doubt.title": "Photo doubt solver",
  "doubt.sub": "Physics, Chemistry ya Maths ke kisi bhi question ki photo lo — Gemini use padhkar tumhari apni API key se step by step solve karega. Photo kabhi store nahi hoti.",
  "doubt.keyNoteA": "Ye ",
  "doubt.keyNoteStrong": "tumhari apni Gemini API key",
  "doubt.keyNoteB": " use karta hai — ek baar Settings mein paste karo (Google AI Studio se free) aur ye is device par encrypted rahegi.",
  "doubt.addKey": "Settings mein key add karo",
  "doubt.inTest": "Tum abhi test de rahe ho — submit karne tak doubt solver off rahega.",
  "doubt.upload": "Photo upload karo ya lo",
  "doubt.uploadHint": "Printed, handwritten ya screenshot — ek question tak tight crop karo, seedha aur achhi light mein lo.",
  "doubt.specific": "Kuch specific? (optional)",
  "doubt.specificPlaceholder": "jaise \"Sirf Q.14 solve karo\" ya \"Meri working check karo — galti kahan hui?\"",
  "doubt.fullSolution": "Poora solution",
  "doubt.hintOnly": "Sirf hint do",
  "doubt.stop": "Roko",
  "doubt.solveAgain": "Phir se solve karo",
  "doubt.getHint": "Hint lo",
  "doubt.solve": "Step by step solve karo",
  "doubt.differentPhoto": "Doosri photo use karo",
  "doubt.reading": "Tumhari photo padhkar solve kar rahe hain…",
  "doubt.answerPlaceholder": "Tumhara step-by-step solution yahan dikhega — shuruaat mein question bilkul waisa jaisa Gemini ne padha, taaki answer par bharosa karne se pehle koi misread pakad sako.",
  "doubt.removePhoto": "Photo remove karo",
  "doubt.uploadedAlt": "Uploaded question",
}

const DICTS: Record<Lang, Record<I18nKey, string>> = { en, hinglish }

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
      if (v === 'hi' || v === 'hinglish') { setLangState('hinglish'); try { window.localStorage.setItem(STORAGE_KEY, 'hinglish') } catch { /* noop */ } }
      else if (v === 'en') setLangState('en')
    } catch { /* private mode — session-only language */ }
  }, [])

  useEffect(() => {
    document.documentElement.lang = 'en' // Hinglish is Roman-script English/Hindi mix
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

/** EN | Hinglish pill for the app header. */
export function LanguageToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useLanguage()
  const options: { value: Lang; label: string }[] = [
    { value: 'en', label: 'EN' },
    { value: 'hinglish', label: 'Hinglish' },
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
          lang="en"
          className={cn(
            'flex h-8 min-w-7 items-center justify-center rounded-full px-1.5 outline-none min-[420px]:min-w-9 min-[420px]:px-2 transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-95 motion-reduce:transition-none',
            lang === o.value
              ? 'bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-[0_8px_20px_-8px_var(--primary)]'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
