// Load before the game catalogues in the combined host. Saved v2 rules remain available
// to an explicit SP_INVASION_RULES=invasion-v2 process and historical replay tools.
process.env.SP_INVASION_RULES ||= 'red-gates';
