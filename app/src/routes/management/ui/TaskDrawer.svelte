<script lang="ts">
	import {
		humanDuration,
		PRIORITIES,
		STATUSES,
		STATUS_LABEL,
		writes,
		type Priority,
		type Status,
		type TaskState
	} from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import CopyButton from './CopyButton.svelte';
	import Drawer from './Drawer.svelte';
	import { cls } from './styles.ts';

	let { task }: { task: TaskState } = $props();
	const ctx = useCtx();

	// Every write funnels through this one live region: a failure is never silent, a success says so.
	let message = $state('');
	let failed = $state(false);
	function say(text: string, bad = false) {
		message = text;
		failed = bad;
		if (!bad) {
			const sent = text;
			setTimeout(() => {
				if (message === sent) message = '';
			}, 1600);
		}
	}
	async function save(run: () => Promise<unknown>, done: string) {
		try {
			await ctx.write(run);
			say(done);
			return true;
		} catch (error) {
			say(error instanceof Error ? error.message : 'That did not save.', true);
			return false;
		}
	}

	const id = $derived(task.id);
	const locked = $derived(task.noId);
	const runs = $derived(
		ctx.board.testRuns.filter(
			(r) =>
				r.task_id?.toLowerCase() === id.toLowerCase() ||
				(r.task_id === null && r.epic === task.epic)
		)
	);
	const prs = $derived(ctx.board.prs.filter((p) => p.task_id.toLowerCase() === id.toLowerCase()));
	const entries = $derived(
		ctx.board.timeEntries.filter((e) => e.task_id.toLowerCase() === id.toLowerCase())
	);
	const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

	let minutes = $state('');
	let timeNote = $state('');
	let prUrl = $state('');

	const move = (status: Status) =>
		save(
			() =>
				task.authored
					? writes.authoredStatus({ taskId: id, status })
					: // Back to where the plan puts it clears the override, never writes the opposite.
						writes.status({ taskId: id, status: status === task.planStatus ? null : status }),
			!task.authored && status === task.planStatus ? 'Following the plan again' : 'Moved'
		);

	const whole = (value: string) => (value.trim() === '' ? null : Number(value));
</script>

<Drawer label={task.text} onclose={ctx.closeTask}>
	{#snippet status()}
		<p
			role="status"
			aria-live="polite"
			class="min-h-[1.5em] text-[0.85rem] {failed ? 'text-red' : 'text-green'}"
		>
			{message}
		</p>
	{/snippet}

	<dl class="flex flex-col gap-3">
		<div>
			<dt class={cls.h3}>Reference</dt>
			<dd>
				{#if task.noId}
					<span class={cls.mono}>no id</span>
				{:else}
					<CopyButton text={task.id}>{task.id}</CopyButton>
				{/if}
			</dd>
		</div>
		<div>
			<dt class={cls.h3}>Epic</dt>
			<dd>
				{task.epic} · Phase {task.phase}
				<!-- Code, not a link: .idea/ is not served, so a link would be dead in the browser. -->
				<code class="block text-[0.72rem] text-mute">../.idea/epics/{task.epic}.md</code>
			</dd>
		</div>
		{#if !task.authored && task.description}
			<div>
				<dt class={cls.h3}>Note from /setup</dt>
				<dd class="text-mute">{task.description}</dd>
			</div>
		{:else if task.authored && task.description}
			<p class="text-mute">{task.description}</p>
		{/if}
	</dl>

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Status</h3>
		<select
			class={cls.field}
			aria-label="Status"
			disabled={locked}
			value={task.status}
			onchange={(e) => move(e.currentTarget.value as Status)}
		>
			{#each STATUSES as status (status)}
				<option value={status}>{STATUS_LABEL[status]}</option>
			{/each}
		</select>
		{#if task.overridden && !task.authored}
			<div>
				<button
					type="button"
					class={cls.linkish}
					onclick={() =>
						save(() => writes.status({ taskId: id, status: null }), 'Following the plan again')}
				>
					Clear override
				</button>
			</div>
		{/if}
		<p class="text-[0.85rem] text-mute">
			{#if task.overridden && task.setAt}
				Set by a person on {day(task.setAt)}.
			{:else if !task.authored}
				Derived from the plan. Moving it here records what you say is happening; it never edits the
				roadmap.
			{/if}
		</p>
		{#if task.unverified}
			<p class="text-[0.85rem] text-warn">
				Done was claimed here, but no exit criterion verifies it yet. It stays unverified and is not
				counted in readiness until /setup checks it.
			</p>
		{:else if task.unconfirmed}
			<p class="text-[0.85rem] text-warn">
				done · unconfirmed: /setup marked this done from commit evidence, and no person has
				confirmed it yet.
			</p>
		{/if}
	</section>

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Priority</h3>
		<select
			class={cls.field}
			aria-label="Priority"
			disabled={locked}
			value={task.priority}
			onchange={(e) =>
				save(
					() => writes.priority({ taskId: id, priority: e.currentTarget.value as Priority }),
					'Priority set'
				)}
		>
			{#each PRIORITIES as priority (priority)}
				<option value={priority}>{priority}</option>
			{/each}
		</select>
		{#if task.priorityOverridden}
			<div>
				<button
					type="button"
					class={cls.linkish}
					onclick={() =>
						save(
							() => writes.priority({ taskId: id, priority: null }),
							'Back to the derived priority'
						)}
				>
					Clear override
				</button>
			</div>
		{/if}
		<p class="text-[0.85rem] text-mute">
			{task.priorityOverridden
				? 'Set by a person, overriding what the phase implies.'
				: 'Derived from the phase this task sits in. Cards sort by it.'}
		</p>
	</section>

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Assignee</h3>
		{#if ctx.people.length === 0}
			<p class="text-mute">Add people on the Team page first.</p>
		{:else}
			<select
				class={cls.field}
				aria-label="Assignee"
				disabled={locked}
				value={task.assigneeIds[0] ?? ''}
				onchange={(e) =>
					save(
						() =>
							writes.assign({
								taskId: id,
								assigneeId: e.currentTarget.value === '' ? null : Number(e.currentTarget.value)
							}),
						'Assigned'
					)}
			>
				<option value="">Unassigned</option>
				{#each ctx.people as person (person.id)}
					<option value={person.id}>{person.name}</option>
				{/each}
			</select>
		{/if}
	</section>

	<section class="flex flex-col gap-3 border-t border-line pt-6">
		<h3 class={cls.h3}>Effort</h3>
		<div class="grid grid-cols-2 gap-3">
			<label class={cls.label}>
				Points
				<input
					type="number"
					min="0"
					class={cls.field}
					disabled={locked}
					value={task.points ?? ''}
					onchange={(e) =>
						save(
							() => writes.task({ taskId: id, points: whole(e.currentTarget.value) }),
							'Points saved'
						)}
				/>
			</label>
			<label class={cls.label}>
				Estimate (min)
				<input
					type="number"
					min="0"
					class={cls.field}
					disabled={locked}
					value={task.estimateMin ?? ''}
					onchange={(e) =>
						save(
							() => writes.estimate({ taskId: id, minutes: whole(e.currentTarget.value) }),
							'Estimate saved'
						)}
				/>
			</label>
		</div>
		<p class="text-[0.85rem] text-mute">
			Points come from the acceptance criterion in .idea/. Editing here records an override in
			board.db; the plan's estimate is never rewritten.
		</p>
		{#if entries.length > 0}
			<ul class="flex flex-col gap-1 text-[0.85rem] tabular-nums">
				{#each entries as entry (entry.id)}
					<li class="flex gap-2">
						<span>{humanDuration(entry.minutes)}</span>
						<span class="text-mute">{day(entry.logged_at)}</span>
						{#if entry.note}<span class="text-mute">{entry.note}</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<p class="text-[0.85rem] text-mute">
			Actual is the sum of logged entries — {humanDuration(task.actualMin)} — never a typed total that
			can disagree with its parts.
		</p>
		<div class="flex flex-wrap items-end gap-2">
			<label class="{cls.label} w-28">
				Minutes to log
				<input
					type="number"
					min="1"
					class={cls.field}
					disabled={locked}
					bind:value={minutes}
					placeholder="min"
				/>
			</label>
			<label class="{cls.label} min-w-[8rem] flex-1">
				<span class="visually-hidden">Note (optional)</span>
				<input
					type="text"
					class={cls.field}
					disabled={locked}
					bind:value={timeNote}
					placeholder="Note (optional)"
				/>
			</label>
			<button
				type="button"
				class={cls.action}
				disabled={locked}
				onclick={async () => {
					if (
						await save(
							() => writes.time({ taskId: id, minutes: Number(minutes), note: timeNote }),
							'Time logged'
						)
					) {
						minutes = '';
						timeNote = '';
					}
				}}
			>
				Log time
			</button>
		</div>
	</section>

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Sprint</h3>
		{#if ctx.board.sprints.length === 0}
			<p class="text-mute">No sprints yet — create one on Status.</p>
		{:else}
			<select
				class={cls.field}
				aria-label="Sprint"
				disabled={locked}
				value={task.sprintId ?? ''}
				onchange={(e) =>
					save(
						() =>
							writes.taskSprint({
								taskId: id,
								sprintId: e.currentTarget.value === '' ? null : Number(e.currentTarget.value)
							}),
						'Sprint set'
					)}
			>
				<option value="">No sprint</option>
				{#each ctx.board.sprints as sprint (sprint.id)}
					<option value={sprint.id}>{sprint.name}</option>
				{/each}
			</select>
		{/if}
	</section>

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Test trail</h3>
		{#if runs.length === 0}
			<p class="text-mute">No test runs linked.</p>
		{:else}
			<ul class="flex max-h-56 flex-col gap-1 overflow-y-auto text-[0.85rem]">
				{#each runs as run (run.id ?? run.name)}
					<li class="flex flex-wrap gap-x-2">
						<span class={run.status === 'passed' ? 'text-green' : 'text-red'}>{run.status}</span>
						<span class="min-w-0 flex-1 break-words">{run.name}</span>
						<span class="text-mute tabular-nums">
							{day(run.ran_at)}{run.task_id === null ? ' · epic-level' : ''}
						</span>
					</li>
				{/each}
			</ul>
			<p class="text-[0.72rem] text-mute">Synced {day(runs[0]?.synced_at)}</p>
		{/if}
	</section>

	{#if task.authored}
		<section class="flex flex-col gap-2 border-t border-line pt-6">
			<h3 class={cls.h3}>Remove</h3>
			<p class="text-[0.85rem] text-mute">
				This is an ad-hoc task, so it can be deleted. A derived task cannot — it comes from the
				plan, and removing it would mean editing .idea/.
			</p>
			<div>
				<button
					type="button"
					class="{cls.action} {cls.danger}"
					onclick={async () => {
						if (await save(() => writes.authoredDelete({ taskId: id }), 'Deleted')) ctx.closeTask();
					}}
				>
					Delete this task
				</button>
			</div>
		</section>
	{/if}

	<section class="flex flex-col gap-2 border-t border-line pt-6">
		<h3 class={cls.h3}>Pull request</h3>
		{#if prs.length === 0}
			<p class="text-mute">None linked.</p>
		{:else}
			<ul class="flex flex-col gap-2 text-[0.85rem]">
				{#each prs as pr (pr.url)}
					<li class="flex flex-wrap items-center gap-2">
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an external address a person pasted -->
						<a class="underline underline-offset-2" href={pr.url} target="_blank" rel="noreferrer">
							{pr.number ? `#${pr.number}` : pr.url}
						</a>
						<span class={cls.pill}>{pr.state ?? 'status unknown'}</span>
						<span class="text-mute">
							{pr.synced_at ? `synced ${day(pr.synced_at)}` : 'never synced'}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
		<div class="flex gap-2">
			<label class="min-w-0 flex-1">
				<span class="visually-hidden">Pull request URL</span>
				<input
					type="url"
					class={cls.field}
					disabled={locked}
					bind:value={prUrl}
					placeholder="https://github.com/…/pull/12"
				/>
			</label>
			<button
				type="button"
				class={cls.action}
				disabled={locked}
				onclick={async () => {
					if (await save(() => writes.pr({ taskId: id, url: prUrl }), 'Pull request attached'))
						prUrl = '';
				}}
			>
				Attach
			</button>
		</div>
		<p class="text-[0.85rem] text-mute">
			State cannot refresh without the GitHub MCP, which is not configured — so an attached link
			reads status unknown rather than inventing one.
		</p>
	</section>
</Drawer>
