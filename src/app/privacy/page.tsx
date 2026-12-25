import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal/LegalPage'

export const metadata: Metadata = { title: 'Privacy Policy — JEE Nexus', description: 'How JEE Nexus collects, uses and protects your data.' }

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" intro="JEE Nexus is a free JEE Main practice and mock-test platform made by Mayank. This policy explains what data we collect, why, and the choices you have. We do not sell your personal data." sections={[
    { heading: 'Data we collect', body: [
      'Account data: username, display name, email address, profile details you add, and a securely hashed password if you register with a password.',
      'Google Sign-In data: if you choose Continue with Google, Google shares your name, email address, profile picture and a unique Google account identifier with us. We use these only to create or sign in to your JEE Nexus account and link it to an existing account with the same verified email. We never receive your Google password.',
      'Learning data: practice attempts, answers, mock-test scores, bookmarks, streaks, XP, planner and revision progress.',
      'Social data: friends, peer-group activity you choose to share, chat and group messages, reactions, polls and reports.',
      'Technical data: session cookies, device/browser information and server logs needed for security, rate limiting and fixing errors. Guest progress may be stored in your browser.',
    ]},
    { heading: 'How we use data', body: [
      'To provide practice, mocks, analysis, peer features and account security; to show your progress and leaderboards; to prevent cheating, spam and abuse; and to improve reliability.',
      'Peer visibility follows your privacy settings. Your email address is not shown to other users.',
    ]},
    { heading: 'AI features and your API keys', body: [
      'AI doubt features use an API key you optionally add in Settings. Keys are encrypted in your browser and sent through our server only to the AI provider you selected (for example Google Gemini, OpenAI, Groq or OpenRouter) to answer your request. We do not store your AI API key on our servers. Questions or photos you submit to AI are sent to that provider under its own privacy policy.',
    ]},
    { heading: 'Service providers', body: [
      'We use Cloudflare to host and protect the website and Supabase to store the database. Google provides Google Sign-In. These providers process data only as needed to run JEE Nexus.',
    ]},
    { heading: 'Cookies', body: [
      'We use essential cookies to keep you signed in and secure the sign-in flow, and browser storage for preferences and guest progress. We do not use advertising cookies.',
    ]},
    { heading: 'Retention and deletion', body: [
      'We keep account and learning data while your account exists so your progress remains available. Encrypted backups are kept for a limited period for disaster recovery. You may request access, correction or deletion of your account and personal data by contacting us; we may need to verify that the request is yours.',
    ]},
    { heading: 'Children', body: [
      'JEE Nexus is intended for JEE aspirants. If you are under 18, use it with a parent or guardian’s permission. Do not share sensitive personal information in chats or profiles.',
    ]},
    { heading: 'Security and changes', body: [
      'We use encrypted connections, hashed passwords, access controls and rate limits, but no online service can guarantee perfect security. We may update this policy and will change the date above when we do.',
    ]},
    { heading: 'Contact', body: [
      'Questions or privacy requests: contact Mayank on Telegram @Mayankaneki or by email at mayankgit9@gmail.com.',
    ]},
  ]} />
}
