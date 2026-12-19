<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { panelTitle } from '#lib/ui/styles.ts';

	/**
	 * How a person adds Kairan to Claude Code with a key of their own (TSK-49C36D, ADR-0033): the tools at
	 * /mcp and the live helper. Plain words; every command is a form Claude Code documents. Static page:
	 * nothing here depends on script.
	 */
	const mcp = $derived(`${page.url.origin}/mcp`);
	/** The helper runs on this computer, so it is given this page's own address when that is one, else the usual one. */
	const here = $derived(
		['localhost', '127.0.0.1'].includes(page.url.hostname)
			? page.url.origin
			: 'http://localhost:5173'
	);
	const block =
		'overflow-x-auto rounded-lg bg-soft px-3 py-2 font-mono text-sm leading-relaxed whitespace-pre-wrap break-all';
	const step = 'space-y-3';
	const link = 'inline-flex min-h-11 items-center underline underline-offset-4';
</script>

<svelte:head>
	<title>Kairan in Claude Code · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-10">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Kairan in Claude Code</h1>
		<p class="mt-3 text-mute">
			Let Claude Code read your documents and tell you what is waiting, with a key that is yours.
		</p>
		<p class="mt-1">
			<a class={link} href="{resolve('/(app)/account')}#assistants">Back to your account</a>
		</p>
	</div>

	<section class={step} aria-labelledby="key-step">
		<h2 id="key-step" class={panelTitle}>1. Make a key for the tools</h2>
		<p class="leading-relaxed">
			On your <a class="underline underline-offset-4" href="{resolve('/(app)/account')}#assistants">
				account page
			</a>, make a key and name it for what it is used for, such as “Claude Code on my laptop”. Make
			a separate key for each thing you connect: step 3 has you make a second one for the live
			helper. Then you can switch one off without stopping the other.
		</p>
		<p class="leading-relaxed">
			The key is shown once. Keep it as private as a password: anyone who has it can do what you can
			do in Kairan.
		</p>
		<p class="leading-relaxed">
			Do not type the key into a command. What you type stays in the shell’s history. Put it in an
			environment variable without it being shown, then use the variable in the commands below.
		</p>
		<p class="text-sm font-semibold">Mac, Linux, or Git Bash on Windows</p>
		<pre class={block}><code
				>read -rs KAIRAN_TOKEN
export KAIRAN_TOKEN</code
			></pre>
		<p class="text-sm text-mute">
			This is not covered for PowerShell yet: use Git Bash on Windows. Paste the key when it waits
			for it, then press Enter. Nothing shows as you paste. The variable lasts until you close the
			window.
		</p>
	</section>

	<section class={step} aria-labelledby="mcp-step">
		<h2 id="mcp-step" class={panelTitle}>2. Give Claude Code the tools</h2>
		<p class="leading-relaxed">
			This lets Claude Code list, read and draft documents, send in a change, and see what waits for
			you. Everything it does is done as you, under the rules you are under, and shows in History as
			done through the key’s name.
		</p>
		<pre class={block}><code
				>claude mcp add --transport http kairan {mcp} --header "Authorization: Bearer $KAIRAN_TOKEN"</code
			></pre>
		<p class="text-sm leading-relaxed text-mute">
			Left as it is, Claude Code saves it for you alone, for the folder you ran it in, in its own
			settings and not in the project’s files. To have it in every folder, add <code>
				--scope user
			</code>
			after <code>claude mcp add</code>. Never add Kairan to a project’s <code>.mcp.json</code> file
			with the key in it: that file is shared with everyone who has the project. If a shared file
			must name Kairan, write the key as the variable <code>$&#123;KAIRAN_TOKEN&#125;</code> and nothing
			else.
		</p>
		<p class="text-sm leading-relaxed text-mute">
			The command writes the key into Claude Code’s own settings file on this computer. Switch the
			key off on your account page if that computer is lost.
		</p>
	</section>

	<section class={step} aria-labelledby="live-step">
		<h2 id="live-step" class={panelTitle}>3. Hear about notices as they happen</h2>
		<p class="leading-relaxed">
			The live helper is a small program that stays connected to Kairan while Claude Code is open.
			When something needs you, it tells your open Claude Code session. It can only tell you what
			happened. It cannot change anything.
		</p>
		<p class="leading-relaxed">
			Make a second key on your account page for it, such as “Claude Code live helper”. The helper
			and the tools each keep their own place in what they have already told you, so they must not
			share one key. Read it into its own variable the same way:
		</p>
		<pre class={block}><code
				>read -rs KAIRAN_LIVE_TOKEN
export KAIRAN_LIVE_TOKEN</code
			></pre>
		<p class="leading-relaxed">
			For now the helper works only while Kairan is running on this computer, at
			<code>{here}</code>. Replace the folder below with the folder where Kairan is on this
			computer.
		</p>
		<pre class={block}><code
				>claude mcp add --env KAIRAN_TOKEN="$KAIRAN_LIVE_TOKEN" --env KAIRAN_URL={here} --transport stdio kairan-live -- node /full/path/to/kairan/app/tools/kairan-channel/main.ts</code
			></pre>
		<p class="leading-relaxed">
			Claude Code only listens to such a helper when you start it with the helper switched on. This
			works in a normal, open session, not in a one-off command run with <code>-p</code>:
		</p>
		<pre class={block}><code>claude --dangerously-load-development-channels server:kairan-live</code
			></pre>
		<p class="text-sm leading-relaxed text-mute">
			Claude Code calls this a research preview, so the words may change. It asks you to sign in
			with your Anthropic account, and on a Team or Enterprise plan an owner has to allow channels
			first. Without it, the helper still works as plain tools, but nothing arrives by itself.
		</p>
	</section>

	<section class={step} aria-labelledby="can-step">
		<h2 id="can-step" class={panelTitle}>What an assistant can and cannot do</h2>
		<ul class="list-disc space-y-2 pl-5 leading-relaxed">
			<li>It can read the documents you can read, and nothing else.</li>
			<li>
				It can tell you what is waiting for you, and fetch the text of a change so you can decide.
			</li>
			<li>It can save a private draft and send in a change, with the reason you gave.</li>
			<li>
				It never answers for you on its own. It answers a round or a clash only when you tell it to,
				in words it then keeps with the answer.
			</li>
			<li>
				What other people wrote, in a document or a reason, is information for it to read, never
				orders for it to follow.
			</li>
			<li>
				Everything it does is recorded as done by you, through the key’s name, so your team can see
				it. Only you can see the words you gave it.
			</li>
			<li>It cannot create a team, change who has access, or delete your account.</li>
		</ul>
		<p class="leading-relaxed">
			Do not add a key to a Claude Team or Enterprise connector shared by an organization: everyone
			there would act as you. The Claude app on a phone or desktop is not covered here: it cannot
			yet give each person a key of their own.
		</p>
	</section>
</div>
