<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const h2 = 'mt-10 text-[clamp(1.375rem,3vw,1.75rem)] tracking-[-0.01em]';
	const list = 'mt-3 list-disc space-y-2 pl-5';
	const link = 'underline underline-offset-2';
	const back = 'inline-flex min-h-11 items-center underline underline-offset-2';
</script>

<svelte:head>
	<title>Privacy · Kairan</title>
	<meta name="description" content="What Kairan keeps, what leaves it, and for how long." />
</svelte:head>

<!-- Under the public header, in the column the app’s other pages use. Every sentence is true of the code and the decision records; privacy.test.ts pins what it can. -->
<div class="mx-auto w-full max-w-3xl px-5 pt-[clamp(2rem,6vw,4rem)] pb-20 sm:px-8">
	<!-- Back where the page is linked from: the account page for someone signed in, the sign-in page otherwise.
	     A link, not the browser's back: the page sends no script. -->
	<p class="text-sm">
		{#if data.account}
			<a class={back} href={resolve('/(app)/account')}>Back to your account</a>
		{:else}
			<a class={back} href={resolve('/signin')}>Back to sign in</a>
		{/if}
	</p>
	<h1 class="mt-1 text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Privacy</h1>
	<p class="mt-3 text-lg text-mute">
		What Kairan keeps about you, what leaves it, and for how long. Where something is not built yet,
		this page says so.
	</p>

	<h2 class={h2} id="who">Who runs Kairan</h2>
	<p class="mt-3">
		Kairan is run by its owner. The owner sets it up and pays for the hosting, and for the checks
		that run on Kairan’s own AI key. Each team also has a team owner, who runs the team inside
		Kairan: who is in it, and who can see what. A copy of Kairan on someone’s computer keeps its
		data on that computer by default; whoever runs it can point it at another database, or switch
		its checks to Anthropic’s service.
	</p>

	<h2 class={h2} id="kept">What Kairan keeps</h2>
	<ul class={list}>
		<li>
			<b class="font-semibold">Your account.</b> Your email address, a scrambled form of your password
			(a scrypt hash, never the password), and when the account was made. Kairan does not ask for your
			name. Inside a team you appear as a label such as “Member 4”. Other members see that label. The
			team owner sees your email address wherever Kairan names you while you are a member: the Team pages,
			History, a line’s record, who owns a document, pending changes and sharing lists.
		</li>
		<li>
			<b class="font-semibold">Your sign-ins.</b> For each signed-in browser, a one-way SHA-256 fingerprint
			of its cookie. For each recovery code, a one-way SHA-256 fingerprint too. The codes and cookies
			themselves are not kept.
		</li>
		<li>
			<b class="font-semibold">Your team.</b> Its name, its roles and departments, and each member’s label,
			role and dates.
		</li>
		<li>
			<b class="font-semibold">Invite links.</b> A one-way SHA-256 fingerprint of the link, when it was
			made and when it ends. A personal invite also keeps the email address it was made for, and the team
			owner sees it, even if that person never signs up.
		</li>
		<li>
			<b class="font-semibold">Access reset links.</b> If you lose your password and your recovery codes,
			your team owner can make a one-time link for you. Kairan keeps a one-way SHA-256 fingerprint of
			it, who made it, when, when it ends (24 hours later) and when it was used or withdrawn. The link
			itself is shown once to the team owner and not kept. The record notes that it was made and used,
			by whom and for whom, never the link. Your Account page says when your access was last reset.
		</li>
		<li>
			<b class="font-semibold">Documents.</b> Every document’s steps and the changes people submit, with
			their reasons and everyone’s answers. Your private drafts, and drafts of documents you have not
			made yet, are kept for you alone.
		</li>
		<li>
			<b class="font-semibold">What the checker found.</b> Its findings and clashes, its suggested wording,
			combined versions and tidy-up passes. Wording suggestions are shown only to the person they are
			for.
		</li>
		<li>
			<b class="font-semibold">The record.</b> Every action, with who did it (their label), when and why.
			When an assistant acts for you, the entry also carries the name of its key, which every reader of
			History sees, and the words you gave it, which are shown to you alone.
		</li>
		<li>
			<b class="font-semibold">Notices.</b> What is new on a document, for each person who can see it.
			A notice holds no document text.
		</li>
		<li>
			<b class="font-semibold">Emails waiting to send.</b> The address, subject, short text and link.
			Kairan does not send real email yet: on a computer they are written to a page instead.
		</li>
		<li>
			<b class="font-semibold">Your assistants’ keys.</b> The name you gave each key, when it was made
			and last used, and a one-way SHA-256 fingerprint. The key itself is shown once, when you make it,
			and is not kept. The name is shown to every reader of History, and in emails, when the key did something.
		</li>
		<li>
			<b class="font-semibold">A team’s own AI key,</b> if the team owner saves one. It is locked with
			AES-256-GCM under a secret that is in the site’s settings and not in the database. Only its last
			four characters are ever shown. It is used for checks only for a model that has a recorded passing
			score on Kairan’s clash test; none has one today, so none is used. If it fails, the team owner is
			told, as one of four fixed sentences with the time, and checks wait: Kairan’s own key never takes
			its place.
		</li>
		<li>
			<b class="font-semibold">Check usage.</b> For each check: the model, the tokens used, and who paid.
		</li>
		<li>
			<b class="font-semibold">Sign-in attempt counters,</b> to slow down guessing. They hold a one-way
			fingerprint of an email address or a network address, not the address.
		</li>
	</ul>

	<h2 class={h2} id="ai">What goes to an AI company</h2>
	<p class="mt-3">Only while the clash checker is switched on, and only these:</p>
	<ul class={list}>
		<li>
			<b class="font-semibold">Each time a change is submitted or made directly,</b> it is checked: the
			document’s title, its official steps, the steps of that change with the reason its author gave,
			and the steps and reasons of up to 30 other changes waiting on the same document. The checker may
			also be asked for better wording of a step it touches, with the title and the official steps around
			it.
		</li>
		<li>
			<b class="font-semibold">Once after each round</b> in which something became official, a tidy-up
			pass reads the title and every official step.
		</li>
		<li>
			<b class="font-semibold">A combined version</b> of a step reads every waiting version of that step
			(with no limit of 30), or both sides of a clash.
		</li>
	</ul>
	<p class="mt-3">
		It never sends private drafts, drafts of new documents, other documents, the words you gave an
		assistant, notices, or anyone’s email address or label.
	</p>
	<p class="mt-3">
		The company Kairan calls today is Anthropic (Claude), when whoever runs Kairan has set that up
		with its key. A team’s own key can be from Anthropic or from OpenAI. It is used only for a model
		with a recorded passing score on Kairan’s clash test, and none has one today, so none is used.
		What Anthropic or OpenAI does with what it receives is governed by their terms, not by this
		page.
	</p>
	<p class="mt-3">
		The practice checker is a plain program inside Kairan. It sends nothing anywhere, and a check it
		made says so (“Checked by the practice checker”). It is what runs on a computer unless whoever
		runs it sets otherwise. If the checker is switched off, nothing is sent.
	</p>
	<p class="mt-3">
		An assistant you connect to Kairan with a key is a service you chose. What it sends to its own
		company is between you and them.
	</p>

	<h2 class={h2} id="where">Where it is kept</h2>
	<p class="mt-3">
		Where a copy of Kairan runs is up to whoever runs it. The plan for the published site is Netlify
		for the site and its background work, and a Supabase database in Ohio, in the United States (AWS
		us-east-2), chosen to sit beside Netlify’s functions. Kairan does not choose where Anthropic
		handles what it is sent. Once live updates are switched on for the published site, your browser
		also connects to Supabase’s live service, only to hear that something is new.
	</p>
	<p class="mt-3">
		Pages load their scripts, styles, fonts and pictures from the site itself, and the site’s
		content policy refuses any others. There are no advertising or tracking scripts.
	</p>

	<h2 class={h2} id="solo">An account with no team</h2>
	<p class="mt-3">
		Anyone can sign up, but a team starts only from an invite link or from a request for access that
		whoever runs Kairan approved. An account that signed up without either is in no team. It has its
		Account page, its Dashboard and its own documents, and nothing else: no Team page, no assistant
		keys, no team key, and no AI check, so nothing it writes is ever sent to an AI company.
	</p>
	<ul class={list}>
		<li>
			<b class="font-semibold">Its documents are for it alone.</b> Only the account that made one can
			read or change it. Nobody else is asked about a change, so a change becomes official as soon as
			it is made. The record keeps every change like any other, signed “Owner”, and it names no team.
			A copy of a team’s data never holds it, even if the account joins a team later: they stay its own
			and are listed apart.
		</li>
		<li>
			<b class="font-semibold">Sharing</b> is by a link its owner turns on, which anyone who has it can
			read without an account, and nobody can change. Without a link, a document with no team is read
			by its owner alone. Turning the link off, or deleting the account, stops it.
		</li>
		<li>
			<b class="font-semibold">If the account is deleted,</b> its documents can be read by nobody, and
			the words in them stay in the record, which refuses deleting, as everything in it does.
		</li>
	</ul>
	<p class="mt-3">
		When you ask for access to Kairan we keep your email address, your role and the team name you
		gave, until we answer. After a request is declined, or its link is used or runs out, we keep it
		for 180 days and then delete it.
	</p>

	<h2 class={h2} id="providers">Signing in with Google or GitHub</h2>
	<p class="mt-3">
		If you sign in with Google or GitHub, Kairan receives from them your account’s id and the email
		address they have verified, and keeps only that id, that email and when you connected it. It
		keeps no token, name or picture, and deleting your account deletes the link.
	</p>

	<h2 class={h2} id="long">How long it is kept</h2>
	<ul class={list}>
		<li>
			<b class="font-semibold">The record is kept for good.</b> The database itself refuses to change
			or delete an entry, for everyone. Kairan has no tool yet to erase words from it.
		</li>
		<li>
			<b class="font-semibold">Deleting your account</b> needs your password, and empties it. Your email,
			password, sessions, recovery codes, access reset links, private drafts, drafts of new documents
			and direct shares are gone. Your assistants’ keys are withdrawn, and your notices, notice settings
			and waiting emails are removed. You leave your team, and the email address can sign up again as
			a new person. An invite link made for your address by a team owner that you used loses the address;
			one nobody used keeps it.
		</li>
		<li>
			<b class="font-semibold">What you wrote stays</b> in your team’s documents and record, under your
			label. The record notes that you left. That includes the words you gave an assistant before it acted
			for you: they stay in the record, and nobody can see them once your account is gone. The names you
			gave your keys stay in History too.
		</li>
		<li>
			<b class="font-semibold">Changes of yours still waiting go back</b> when the team owner removes
			you or your account is deleted, and nobody is asked about them any more. The record keeps that they
			went back.
		</li>
		<li>
			<b class="font-semibold">A team owner</b> can delete their account only once nobody else is in the
			team. The team then stays, with its documents and record, and nobody can reach it. Its AI key is
			removed.
		</li>
		<li>
			<b class="font-semibold">Browsers</b> stay signed in for up to 30 days, renewed while you use Kairan.
			You can sign out of this one on the Account page.
		</li>
	</ul>

	<h2 class={h2} id="copy">A copy of a team’s data</h2>
	<p class="mt-3">
		The team owner can download a copy of all the team’s data, from Team data, after typing their
		password again. Nobody else can, and no assistant’s key can. Each download is one entry in the
		record, with how much it held and none of its content. On the published site, the copy stays off
		until the TEAM_KEY_SECRET setting is set.
	</p>
	<p class="mt-3">
		<b class="font-semibold">It holds</b> the team and its roles and departments; its members past and
		present (their label, role and dates, and their account’s id, email and when it was made); every document,
		archived ones too, with its steps; the record; changes with their steps and answers; what the clash
		checker found; the combined versions and wording passes offered to everyone who can edit; freshness
		asks; shares; and each check’s usage.
	</p>
	<p class="mt-3">
		<b class="font-semibold">It leaves out</b> password hashes, sessions, recovery codes, assistants’
		keys, invite and reset links, the team’s sealed AI key, sign-in counters, people’s drafts, each person’s
		notices and emails, the words people gave their assistants, and wording suggestions (which belong
		to one person).
	</p>
	<p class="mt-3">
		The copy is one signed file. Anyone who holds it can read the team’s documents and record, so
		keep it as carefully as the site itself. Putting a copy back is a command run by whoever runs
		Kairan, never a page, and only into a database that does not hold the team yet. After that
		nobody brought back by the copy has a password: the command shows a one-time link for the team
		owner once, the team owner makes one for each member, and the team owner saves the team’s AI key
		again.
	</p>

	<h2 class={h2} id="cookies">Cookies</h2>
	<p class="mt-3">Kairan sets cookies only to work, never to follow you.</p>
	<ul class={list}>
		<li>
			<b class="font-semibold">kairan_session</b> keeps you signed in. Set when you sign in, for up to
			30 days. Scripts cannot read it.
		</li>
		<li>
			<b class="font-semibold">kairan_zone</b> is your time zone, so times show in your own. Your browser
			sets it, for a year, and only with scripts on.
		</li>
		<li>
			<b class="font-semibold">
				kairan_sidebar, kairan_activity, kairan_activity_share and kairan_look
			</b>
			remember how you like the sidebar, the activity panel and document style. A year.
		</li>
		<li>
			<b class="font-semibold">kairan_oauth_google and kairan_oauth_github</b> hold a sealed note about
			a sign-in that is under way with Google or GitHub, so that only the browser that began it can finish
			it. Set when you start, for 10 minutes, sent only to the sign-in pages. Scripts cannot read them.
		</li>
		<li>
			<b class="font-semibold">kairan_claim_google and kairan_claim_github</b> hold a sealed note when
			Google or GitHub has shown that your email is yours, but an account here already uses it and nobody
			ever showed that account to own it. The note waits while you choose whether to take that account
			over, and works once. 10 minutes, sent only to the sign-in pages. Scripts cannot read them.
		</li>
		<li>
			<b class="font-semibold">kairan-offered</b> remembers which finished drafts you were already asked
			about, so you are asked once. 90 days.
		</li>
	</ul>

	<h2 class={h2} id="signals">Live signals and email</h2>
	<p class="mt-3">
		When something new happens, Kairan tells your open page or your assistant only that there is
		something new. The signal carries no words. Your page or assistant then reads the list from
		Kairan with your own access.
	</p>
	<p class="mt-3">
		The emails Kairan writes name who did what, on which document, with any deadline and a link.
		They never hold a step’s text or anyone’s reason. When an assistant did it, the email names the
		key it went through. You can turn email off for every kind except “needs your answer” and “a
		change waits for your sign-off”, which always email.
	</p>

	<h2 class={h2} id="contact">Who to ask</h2>
	<p class="mt-3">
		Ask your team owner first: they run your team and can remove members. You can delete your own
		account yourself on the
		<a class={link} href={resolve('/(app)/account')}>Account page</a>. For anything about Kairan
		itself, there is no address to write to yet. It is to come.
	</p>

	<p class="mt-10 text-sm text-mute">
		<a class={link} href={resolve('/signin')}>Sign in</a> ·
		<a class={link} href={resolve('/')}>Home</a>
	</p>
</div>
