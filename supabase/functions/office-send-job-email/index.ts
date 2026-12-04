// This endpoint does not send email.
// Invoice and job emails leave only when an admin presses Send in Sumak Ops.
// Do not point a bot at this URL. The deployed function stays a 410 stub.

Deno.serve(() => new Response(JSON.stringify({ error: 'Disabled' }), {
  status: 410,
  headers: { 'Content-Type': 'application/json' },
}));
