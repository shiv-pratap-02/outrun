import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Privacy — Aura Run' };

// Update the date whenever this page changes
const OPERATOR = 'Shivpratap';
const CONTACT = 'Sp1073076@gmail.com';
const UPDATED = '29 December 2026';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="font-serif text-2xl">{title}</h2>
      <div className="mt-2 space-y-3 text-[15px] leading-relaxed text-zinc-300 [&_b]:font-semibold [&_b]:text-white [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <main className="min-h-[100dvh] bg-[#121212] text-white">
      <div className="mx-auto max-w-xl px-6 pb-16 safe-top">
        <Link href="/" replace className="inline-flex min-h-[44px] items-center text-sm text-zinc-400">
          Back to the app
        </Link>
        <h1 className="mt-6 font-serif text-[44px] leading-[1.05] tracking-tight">Your privacy</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Aura Run is run by {OPERATOR}. Last updated {UPDATED}.
        </p>

        <Section title="What we save">
          <ul>
            <li>
              <b>Your account:</b> your email address, when you signed up, and your password in scrambled form. We can&apos;t read the password.
            </li>
            <li>
              <b>Your profile:</b> your name, picture, gender, activities and whether your profile is public. You can skip the picture and choose
              &quot;Prefer not to say&quot; for gender.
            </li>
            <li>
              <b>Your runs:</b> the exact route, start time, length, distance, pace, estimated calories, and the title, map style and colour.
            </li>
            <li>
              <b>Your tiles:</b> the squares on the map you won, with the run and the time they come from.
            </li>
            <li>
              <b>Password emails:</b> when and how often you asked for one.
            </li>
          </ul>
          <p>We use this to run the app: to sign you in, show you your runs, and work out tiles and the leaderboard. There are no ads and no trackers, and we don&apos;t sell your data.</p>
        </Section>

        <Section title="Your location">
          <p>
            While the app is open and you allow it, your phone uses your location to show you on the map. We save it only during a run, from Start to
            Finish, without the pauses.
          </p>
          <p>
            To show tiles, the app also sends us which part of the map you are looking at. We don&apos;t save that, but it can appear in technical logs
            for a limited time.
          </p>
        </Section>

        <Section title="What other runners see">
          <ul>
            <li>
              <b>Your tiles.</b> They show roughly where you run, and they all have the same colour. Tiles within about 200 metres of your start and
              finish are left out, so they don&apos;t point to your home.
            </li>
            <li>
              <b>Your place on the leaderboard,</b> with your number of tiles and their area.
            </li>
            <li>
              <b>Your name,</b> only if your profile is public. Otherwise they see &quot;Private runner&quot;.
            </li>
          </ul>
          <p>They never see your routes, email, picture, gender or activities, unless you share a picture of a run yourself.</p>
        </Section>

        <Section title="What stays on your phone">
          <p>
            Your sign-in, the run in progress, runs that still have to be sent, and your choices in the share templates. Photos you add to a share template
            are not sent to us. We don&apos;t use cookies.
          </p>
        </Section>

        <Section title="Companies that help us">
          <ul>
            <li>
              <b>Vercel</b> runs the app and <b>Neon</b> stores the data, both in Singapore. Vercel also sees your internet address.
            </li>
            <li>
              <b>OpenFreeMap</b> sends the map to your phone, so it sees your internet address and which area you look at.
            </li>
            <li>
              <b>Google Fonts</b> sends the lettering to your phone, so it sees your internet address.
            </li>
            <li>
              <b>Gmail (Google)</b> sends the email if you forget your password. It gets your email address.
            </li>
          </ul>
        </Section>

        <Section title="If you are under 18">
          <ul>
            <li>
              <b>Ask first.</b> Read this page with a parent or guardian, and only sign up if they agree.
            </li>
            <li>
              <b>Keep your profile private.</b> New profiles are private until you change it.
            </li>
            <li>
              <b>Be careful with pictures of your runs.</b> The route can show where you live or go to school.
            </li>
          </ul>
          <p>
            Parents and guardians can write to {CONTACT} to see, correct or delete their child&apos;s data. If your child signed up without your
            agreement, tell us and we delete the account.
          </p>
        </Section>

        <Section title="Changing or deleting your data">
          <p>
            You can change your profile under Settings. Under <b>Settings, Delete account</b> you delete your profile, runs and tiles at once. The
            database keeps a history for repairs, so deleted data can remain there for a limited time before it is gone. Until you delete your
            account, we keep your data.
          </p>
          <p>For a copy of your data, a question or a complaint, write to {CONTACT}.</p>
        </Section>
      </div>
    </main>
  );
}
