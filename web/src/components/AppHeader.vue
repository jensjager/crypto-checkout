<template>
	<header class="app-header">
		<div class="brand">
			<strong>DEMO</strong> <span class="brand-sub">checkout</span>
		</div>
		<span>{{ NETWORK }}</span>
	</header>
</template>

<script setup>
import { NETWORK } from "../chain.js";
</script>
