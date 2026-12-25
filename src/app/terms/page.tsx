import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal/LegalPage'

export const metadata: Metadata = { title: 'Terms of Service — JEE Nexus', description: 'Terms for using JEE Nexus.' }

export default function TermsPage() {
  return <LegalPage title="Terms of Service" intro="By using JEE Nexus, you agree to these terms. JEE Nexus is a free, independent JEE Main practice platform made by Mayank. It is not affiliated with or endorsed by NTA, JEE, IITs or any coaching institute." sections={[
    { heading: 'The service', body: [
      'JEE Nexus provides previous-year questions, practice, mock tests, analysis, study tools, peer features and optional AI doubt help. Features may change, pause or be removed, and the service is provided as available without a guarantee of uninterrupted access.',
      'Scores, percentile estimates, solutions and AI answers are study aids only. They may contain errors and do not guarantee any exam result, rank or admission. Always verify important information with official sources.',
    ]},
    { heading: 'Your account', body: [
      'Provide accurate account information, keep your login secure, and tell us about unauthorised use. You are responsible for activity under your account. If you are under 18, use JEE Nexus with a parent or guardian’s permission.',
    ]},
    { heading: 'Fair use', body: [
      'Do not cheat in peer tests, scrape or overload the service, bypass security or answer protections, impersonate others, spam, harass, post unlawful or abusive content, or use JEE Nexus to infringe anyone’s rights. We may limit, suspend or remove accounts or content that break these rules.',
    ]},
    { heading: 'Content', body: [
      'Exam questions belong to their respective owners and are provided for personal study. The JEE Nexus name, design and original material belong to Mayank. You keep ownership of content you post, and you give us permission to store and display it as needed to operate the service.',
      'Do not upload content you do not have the right to share. Report suspected copyright or safety issues to the contact below.',
    ]},
    { heading: 'AI features', body: [
      'AI features require your own provider API key and are subject to that provider’s terms and charges. AI output can be wrong; verify solutions before relying on them. Do not submit sensitive personal data to AI features.',
    ]},
    { heading: 'Liability', body: [
      'To the extent permitted by law, JEE Nexus and Mayank are not liable for indirect or consequential loss, lost progress, exam outcomes or decisions made based on content or AI output. Nothing in these terms limits liability that cannot legally be limited.',
    ]},
    { heading: 'Changes and law', body: [
      'We may update these terms and will change the date above when we do. Continued use after an update means you accept the updated terms. These terms are governed by the laws of India.',
    ]},
    { heading: 'Contact', body: [
      'Questions: contact Mayank on Telegram @Mayankaneki or by email at mayankgit9@gmail.com.',
    ]},
  ]} />
}
