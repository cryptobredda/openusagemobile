# Compatibility fixtures

The JSON Schema records the permissive subset of the upstream
`openusage.limits.v1` contract consumed by both PulseQuota clients. The fixture
intentionally includes an unknown provider and resource. Clients must render
that data generically instead of using a fixed provider allow-list.

The schema describes provider and resource invariants without closing objects
to future upstream fields.
