<script lang="ts">
	import './management.css';
	import Dashboard from './Dashboard.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Management · Kairan</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<Dashboard {data} />
