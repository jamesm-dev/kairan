<script lang="ts">
	import { resolve } from '$app/paths';
	import Logo from '#lib/ui/Logo.svelte';
	import Wordmark from '#lib/ui/Wordmark.svelte';

	// Words from the product spec's page. Names, dates and steps are examples, and say so.
	const wrap = 'mx-auto max-w-6xl px-5 sm:px-8';
	const button =
		'inline-flex min-h-11 items-center justify-center rounded-[10px] border-2 px-4 font-semibold';
	const sectionHeading = 'max-w-3xl text-[clamp(1.75rem,3.4vw,2.5rem)] tracking-[-0.01em]';
	const lead = 'mt-4 max-w-3xl text-lg';

	const chips = ['Teams, solo users, or 1 human + agents', 'Web app and MCP', 'Everything audited'];

	const exampleSop = [
		{ text: 'Before day 1: welcome email and HR paperwork' },
		{ text: 'Day 1: team intros and tool accounts' },
		{ text: 'Day 3: laptop ready', key: true },
		{ text: 'Assign a buddy' },
		{ text: 'Week 4: 30-day check-in' }
	];

	const others = [
		['Mem0 / OpenMemory', 'Shared AI memory over MCP. Built for one person, not team review.'],
		[
			'Zep / Graphiti',
			'Memory as a knowledge graph. Developer infrastructure, not a doc workflow.'
		],
		['ourmem', 'Team memory with versioning. No negotiation between people.'],
		['Atlan', 'Enterprise context for agents. Business data, not everyday docs.'],
		['GitBook', 'Change requests and merge conflicts. Resolved by hand, no record of why.'],
		['Notion, Google Docs', 'Live editing and comments. Nobody is told they were contradicted.']
	];

	const steps = [
		['Draft privately', 'You or your agent edits. Nothing is shared until you say so.'],
		['Submit with a reason', 'Say "submit this update". Tiny edits only go out if you ask.'],
		[
			'A batch goes out',
			'Where the team owner turns approval on, changes go out together, at most daily, with 48 hours to answer. Elsewhere they are official at once.'
		],
		[
			'The mediator compares',
			'Additions merge quietly and wording gets a suggestion. Only real contradictions go to the people.'
		],
		['The team responds', 'Agree, object, or stay silent. No reply by the deadline counts as yes.'],
		[
			'It becomes official',
			'Objections show beside the change. Anyone can reopen a line later, with a reason.'
		]
	];

	const rules = [
		['Submit when ready.', 'Drafts stay private until you say so.'],
		[
			'Approval when you want it.',
			'The team owner turns it on for a department or the whole team. Each document can set how often changes go out.'
		],
		['Silence is a yes.', 'No reply by the deadline counts as agreeing.'],
		['Objections are recorded.', 'Each one shows beside the change, with its reason.'],
		[
			'A majority sends it back.',
			'If more than half of everyone involved objects, the change goes back for negotiation.'
		],
		['Reopen with a reason.', 'Approved lines can change, through approval again.']
	];

	type Mark = 'clash' | 'settled' | undefined;
	const history: { when: string; what: string; why: string; mark?: Mark }[] = [
		{
			when: 'Dec 12',
			what: 'Ben submitted, through his agent',
			why: '"IT needs 48 hours to set one up."'
		},
		{ when: 'Dec 13', what: 'Clash found', why: "Ana's draft said day 1.", mark: 'clash' },
		{
			when: 'Dec 14',
			what: 'Ana agreed to day 3',
			why: '"That\'s what IT told me too."',
			mark: 'settled'
		},
		{
			when: 'Dec 15',
			what: 'Dev objected',
			why: '"New hires lose two working days."',
			mark: 'clash'
		},
		{
			when: 'Dec 16',
			what: 'Approved, with the objection shown',
			why: "Cara didn't reply, so it counted as yes.",
			mark: 'settled'
		}
	];
	const dot: Record<string, string> = {
		clash: 'before:border-red before:bg-red',
		settled: 'before:border-black before:bg-mint',
		none: 'before:border-ink before:bg-paper'
	};

	const does = [
		'Tells everyone what changed',
		'Sorts edits into additions, wording and clashes',
		"Relays each side's reasons",
		'Suggests a combined version',
		'Warns when your draft collides with new changes',
		'Asks owners to confirm sections nobody has checked in 90 days'
	];
	// What a team gets today, beyond the steps above.
	const features = [
		[
			'Your agent works here too',
			'Give Claude Code or another MCP assistant a key. It reads, drafts and submits with your reason, and hears what is new. Whatever it does says it came through its key.'
		],
		[
			'Why? beside every line',
			'Tap Why? on a line and its record opens beside the text: who changed it, who agreed, who objected, and their reasons.'
		],
		[
			'Activity at a glance',
			'Beside each document: what waits for your answer, what clashes, and the latest changes. Every change, old against new, is one tap away.'
		],
		[
			'Told when it matters',
			'Notices arrive while the page is open, and an email when a change waits for your answer and you are away.'
		],
		[
			'Departments and roles',
			'Share a document with a department, with people, or with the whole team. Roles decide who reads, who edits and who approves.'
		],
		[
			'Nothing goes stale',
			'A step nobody has checked in 90 days asks its last editor to confirm it, and a draft hears when the text under it changed.'
		],
		[
			'Your files stay yours',
			'Download a document as Markdown, HTML, PDF or Word, or a whole team as an Obsidian vault.'
		],
		[
			'Your own AI account',
			"The clash checker can run on your team's own Claude or OpenAI key, on models that passed Kairan's test."
		]
	];

	const never = [
		'Accepts, rejects or merges on its own',
		'Gives up your position for you',
		'Uses your unsubmitted drafts without asking you',
		'Hides objections, silence or owner overrides',
		'Edits the record'
	];
</script>

<svelte:head>
	<title>Kairan · One doc. Everyone's input. A record of why.</title>
	<meta
		name="description"
		content="A shared team document where an AI mediator flags contradictions, helps the people involved settle them, and records why every line says what it says."
	/>
</svelte:head>

<!-- The mint stays mint in dark mode, as on the spec's page, so this band uses fixed black and white. -->
<section class="bg-mint text-black">
	<div
		class="{wrap} grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14 lg:py-20"
	>
		<div>
			<p class="mb-6 flex items-center gap-3">
				<span class="size-11 flex-none [--peak:var(--color-white)]"><Logo /></span>
				<span class="text-[clamp(1.5rem,2.6vw,1.875rem)]"><Wordmark /></span>
			</p>
			<h1 class="mb-5 text-[clamp(2.25rem,5vw,3.25rem)] tracking-[-0.02em]">
				One doc. Everyone's input. A record of why.
			</h1>
			<p class="text-lg">
				People and their AI agents write to one shared document. When edits clash, Kairan's mediator
				asks the people involved and helps them agree. Humans decide; the agent just helps.
			</p>
			<ul role="list" class="mt-5 flex flex-wrap gap-2">
				{#each chips as chip (chip)}
					<li class="rounded-full border-[1.5px] border-black px-3 py-1 text-sm font-medium">
						{chip}
					</li>
				{/each}
			</ul>
			<div class="mt-7 flex flex-wrap gap-3">
				<a class="{button} border-black bg-black text-white" href={resolve('/request-access')}>
					Ask for access
				</a>
				<a class="{button} border-black hover:bg-black/5" href={resolve('/example')}>
					See an example SOP
				</a>
				<a class="{button} border-transparent underline underline-offset-4" href="#how">
					How it works
				</a>
			</div>
			<p class="mt-7 border-l-[3px] border-black pl-3 text-[0.9375rem]">
				Named after the <i>kairanban</i> (<span lang="ja">回覧板</span>), the board Japanese
				neighbours pass from house to house. Each household reads it, stamps it and passes it on.
			</p>
		</div>

		<figure
			class="rounded-2xl border-2 border-black bg-paper p-4 text-ink shadow-block sm:p-6 sm:shadow-block-lg"
		>
			<div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
				<p class="font-display text-lg font-bold">New hire onboarding</p>
				<p class="text-sm text-mute">One SOP, with its reasons</p>
			</div>
			<ol role="list" class="space-y-1">
				{#each exampleSop as line, i (line.text)}
					<li class={['flex gap-3 rounded-md px-2 py-1.5', line.key && 'bg-hi font-semibold']}>
						<span class="w-5 flex-none font-display font-bold tabular-nums">{i + 1}</span>
						<span>{line.text}</span>
					</li>
				{/each}
			</ol>
			<p class="mt-4 rounded-r-lg border-l-[3px] border-ink bg-soft px-3 py-2 text-sm">
				<b>Why day 3?</b> Ben proposed it, because IT needs 48 hours. Ana agreed on Dec 14. Cara didn't
				reply, so it counted as yes. Official on Dec 16.
			</p>
			<figcaption class="mt-3 text-sm text-mute">Names and steps are examples.</figcaption>
		</figure>
	</div>
</section>

<section class="border-b border-line">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>Others store memory. Kairan settles disagreements.</h2>
		<p class={lead}>
			Shared AI memory and docs with change requests already exist. None of them tell you when
			you've been contradicted, or why a line says what it says.
		</p>
		<!-- Phone first: a ruled list. From md up, the same items become cards in two columns. -->
		<ul role="list" class="mt-8 grid md:grid-cols-2 md:gap-3">
			{#each others as [name, what] (name)}
				<li class="border-t border-line py-3 md:rounded-xl md:border md:px-4">
					<p class="font-display font-bold">{name}</p>
					<p class="text-[0.9375rem] text-mute">{what}</p>
				</li>
			{/each}
			<li
				class="mt-3 rounded-xl border border-black bg-mint px-4 py-3 text-black md:col-span-2 md:mt-0"
			>
				<p class="font-display font-bold">Kairan</p>
				<p class="text-[0.9375rem]">
					Flags clashes, gets the team to agree, and keeps the reason for every line.
				</p>
			</li>
		</ul>
	</div>
</section>

<section id="how" class="border-b border-line">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>Submit, settle, approve</h2>
		<p class={lead}>
			Drafts stay private until you submit them. Then the team gets a clear deadline to agree or
			object, and the mediator only steps in when edits really clash.
		</p>
		<!-- Phone first: the number beside each step, in a ruled list. From sm up, cards in a grid. -->
		<ol
			role="list"
			class="mt-8 grid border-b border-line sm:grid-cols-2 sm:gap-3 sm:border-b-0 lg:grid-cols-3"
		>
			{#each steps as [title, text], i (title)}
				<li
					class="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 border-t border-line py-4 sm:block sm:rounded-xl sm:border-2 sm:p-4"
				>
					<span
						class="grid size-8 place-items-center rounded-lg bg-mint font-display font-bold text-black sm:mb-3"
					>
						{i + 1}
					</span>
					<div>
						<h3 class="text-lg">{title}</h3>
						<p class="mt-1 text-[0.9375rem] text-mute">{text}</p>
					</div>
				</li>
			{/each}
		</ol>
		<div class="mt-4 rounded-xl border-2 border-ink p-4 sm:p-5">
			<h3 class="text-lg">When edits clash</h3>
			<p class="mt-1">
				The mediator tells each side what the other wrote, and why. People settle it. If they can't,
				both versions stay in the document, marked unresolved, until they do.
			</p>
		</div>
	</div>
</section>

<section class="border-b border-line">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>Silence is a yes. Every why is on file.</h2>
		<div class="mt-8 grid items-start gap-10 lg:grid-cols-2">
			<ul role="list">
				{#each rules as [rule, detail] (rule)}
					<li class="border-t border-line py-3"><b class="font-semibold">{rule}</b> {detail}</li>
				{/each}
			</ul>
			<div>
				<h3 class="text-lg">Why does line 3 say day 3?</h3>
				<p class="mt-1 mb-5 text-sm text-mute">The record of one line, from the example above.</p>
				<ol role="list" class="ml-2 border-l-2 border-line pl-6">
					{#each history as event (event.when)}
						<li
							class={[
								'relative pb-4 before:absolute before:top-1.5 before:-left-[calc(1.5rem+7px)] before:size-3 before:rounded-full before:border-2',
								dot[event.mark ?? 'none']
							]}
						>
							<p class="text-sm text-mute">{event.when}</p>
							<p class="font-semibold">{event.what}</p>
							<p class="text-[0.9375rem]">{event.why}</p>
						</li>
					{/each}
				</ol>
			</div>
		</div>
		<p class="mt-6 rounded-2xl bg-soft px-5 py-4 text-[0.9375rem]">
			<b>Everything is recorded</b>, and nothing can be changed afterwards, not even by owners and
			admins: submissions, deadlines, agreements (silent ones too), objections, clashes, reopen
			requests and overrides. Each entry holds who, when, before and after, and why.
		</p>
	</div>
</section>

<section class="border-b border-line">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>People decide. The mediator helps.</h2>
		<div class="mt-8 grid gap-3 md:grid-cols-2">
			<div class="rounded-2xl bg-mint px-5 py-4 text-black">
				<h3 class="text-lg">The mediator does</h3>
				<ul class="mt-2 list-disc space-y-1.5 pl-5">
					{#each does as item (item)}<li>{item}</li>{/each}
				</ul>
			</div>
			<div class="rounded-2xl border-2 border-ink px-5 py-4">
				<h3 class="text-lg">It never does</h3>
				<ul class="mt-2 list-disc space-y-1.5 pl-5">
					{#each never as item (item)}<li>{item}</li>{/each}
				</ul>
			</div>
		</div>
	</div>
</section>

<section class="border-b border-line">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>Everything else a team needs</h2>
		<p class={lead}>
			Built around the record, so every part of Kairan can answer "why does it say this?"
		</p>
		<!-- Phone first: a ruled list. From sm up, cards in a grid. -->
		<ul role="list" class="mt-8 grid sm:grid-cols-2 sm:gap-3 lg:grid-cols-4">
			{#each features as [title, text] (title)}
				<li class="border-t border-line py-4 sm:rounded-xl sm:border sm:p-4">
					<h3 class="text-lg">{title}</h3>
					<p class="mt-1 text-[0.9375rem] text-mute">{text}</p>
				</li>
			{/each}
		</ul>
	</div>
</section>

<section class="bg-ink text-paper">
	<div class="{wrap} py-16 sm:py-20">
		<h2 class={sectionHeading}>Teams join by invite</h2>
		<p class={lead}>
			Ask for access and tell us about your team. Once you are approved, you get a link to set it
			up, with you as its owner, and you invite the rest.
		</p>
		<p class="mt-3 max-w-3xl text-[0.9375rem] text-paper/75">
			Just want to write for yourself? Create an account with no team, and share a document with
			anyone through a read-only link. Sign in with a password, Google or GitHub.
		</p>
		<div class="mt-7 flex flex-wrap gap-3">
			<a class="{button} border-black bg-mint text-black" href={resolve('/request-access')}>
				Ask for access
			</a>
			<a class="{button} border-paper hover:bg-paper/10" href={resolve('/example')}>
				See an example SOP
			</a>
		</div>
	</div>
</section>

<footer class="{wrap} flex flex-wrap items-center gap-x-3 gap-y-1 py-8 text-sm text-mute">
	<span class="text-ink"><Wordmark /></span>
	<span>One doc. Everyone's input. A record of why.</span>
</footer>
