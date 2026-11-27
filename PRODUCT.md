# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One user: the owner, on their own tailnet devices, mostly a phone on the go. A quick glance or a wake, often outside the home.

## Product Purpose

hive (called metal until 2026-11-27) is a home server setup. Its control page shows whether comb, the machine that sleeps, is awake. From it the owner can wake or suspend comb, open a Stack, see what woke comb, how long it has been on and today's wakes and suspends. Later it will also show Cloudflare job queues (bees) and storage (honey). Success: the state is clear at a glance and the right action is one tap away.

## Positioning

comb sleeps by default and is woken only when needed: scout (an always-on Pi Zero running gateway) wakes it on the owner's tap or on a request to a Stack, and suspends it again once idle. The page is the window on that wake/sleep rhythm.

## Operating Context

- The browser calls gateway and hostd directly, so the page works only from a tailnet device.
- State comes from gateway's `GET /status`, polled about every 12 s; Wake goes to gateway, Suspend to hostd.
- Static app on Cloudflare Pages.

## Capabilities and Constraints

- Machines: scout (always on, gateway), comb (sleeps; runs hostd, the Stacks and the HDD).
- Controls: Wake, Suspend, Auto-wake and Auto-suspend switches, a link to each Stack.
- Shown: state, how long awake, woken by, the sleep countdown, last wake duration, time on today, today's events.
- Planned, not built: jobs (bees) and storage (honey). `bee` and `honey` are proposed terms, not settled.

## Brand Commitments

- Name: hive. Bee theme: scout, comb, bee, honey.

## Evidence on Hand

- Real stack names: immich, popcorn, unreel. No usage numbers; mockups use illustrative values.

## Product Principles

- State first: awake or asleep must read in under a second.
- One obvious action: Wake when asleep, Suspend when awake.
- Quiet when nothing happens: comb asleep is the normal state, not an error.
