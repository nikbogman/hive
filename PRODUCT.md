# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One user: the owner, on their own tailnet devices, mostly a phone on the go. A quick glance or a wake, often outside the home.

## Product Purpose

homelab is a home server setup. Its control page shows whether compute, the machine that sleeps, is awake. From it the owner can wake or suspend compute, open a Stack, see what woke compute, how long it has been on and today's wakes and suspends. Later it will also show pending Jobs and storage. Success: the state is clear at a glance and the right action is one tap away.

## Positioning

compute sleeps by default and is woken only when needed: hub (the always-on TV box) wakes it on the owner's tap or on a request to a Stack, and suspends it again once idle. The page is the window on that wake/sleep rhythm.

## Operating Context

- The hub program serves the page, so it works only from a tailnet device.
- It renders the page from its own state; the page refreshes about every 12 s. Wake and Suspend both go to it.
- No framework or build step: Go templates and one small script, shipped inside the hub program.

## Capabilities and Constraints

- Machines: hub (always on; the hub program and small Stacks), compute (sleeps; the compute program, the heavy Stacks and the HDD).
- Controls: Wake, Suspend, Auto-wake and Auto-suspend switches, a link to each Stack.
- Shown: state, how long awake, woken by, the sleep countdown, last wake duration, time on today, today's events.
- Planned, not built: pending Jobs on the page, and storage.

## Brand Commitments

- Name: homelab. Parts are named for what they do: hub, compute, homelab, runner.

## Evidence on Hand

- Real stack names: immich, popcorn, unreel. No usage numbers; mockups use illustrative values.

## Product Principles

- State first: awake or asleep must read in under a second.
- One obvious action: Wake when asleep, Suspend when awake.
- Quiet when nothing happens: compute asleep is the normal state, not an error.
