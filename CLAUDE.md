# Repo conventions

- Read `docs/adr/` before changing architecture; record new decisions as ADRs (MADR, `docs/adr/NNNN-title.md`).
- Run the full test suite before every commit you call done; the command is in README "Tests".
- Public text (README, ADRs, code, commits, UI copy) in English; `docs/how-it-works.pt-BR.md` in Portuguese.
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The rules below are binding. Their §10 self-review is mandatory before any PR.

# ANTI-AI SLOP — GLOBAL DEVELOPMENT RULES

## Core Directive

You are building a production-grade software product, not generating a portfolio showcase, a Dribbble concept, or a generic SaaS template.

Your output must look and behave like a mature product designed, developed, reviewed, and maintained by an experienced engineering and product team.

Avoid all recognizable patterns associated with generic AI-generated interfaces and disposable AI-generated code.

## 1. Design Principles

- Prioritize usability, clarity, consistency, and information hierarchy.
- Design according to the actual business domain and user workflows.
- Never add visual elements without a clear purpose.
- Prefer understated, functional interfaces over decorative interfaces.
- Avoid generic SaaS aesthetics.
- Do not imitate popular design trends without a concrete reason.
- Every design decision must serve usability, identity, or information architecture.

## 2. Visual Restrictions

Avoid by default:

- Unnecessary gradients, especially purple/blue gradients.
- Excessive glassmorphism, blur, and translucent surfaces.
- Decorative glowing effects.
- Excessive rounded corners.
- Unnecessary shadows.
- Excessive whitespace.
- Giant headings and oversized typography.
- Excessive cards and nested cards.
- Decorative icons, floating shapes, and random illustrations.
- Emoji as substitutes for professional interface icons.
- Rainbow color palettes.
- Excessive animations and hover effects.

These elements are not absolutely forbidden, but require a specific design justification.

## 3. Design System

- Always inspect and reuse the existing design system before creating components.
- Use design tokens for colors, typography, spacing, borders, radii, and shadows.
- Never introduce arbitrary values when an existing token is appropriate.
- Maintain consistent component behavior across the application.
- Do not recreate existing components unnecessarily.
- Do not introduce a new visual language without explicit justification.

## 4. Typography and Layout

- Use a consistent typographic scale.
- Prioritize readability and information density.
- Avoid oversized typography.
- Use font weights intentionally.
- Maintain consistent spacing and alignment.
- Do not use empty space as decoration.
- Optimize layouts for the actual content they display.

## 5. Data-Heavy Interfaces

- Prioritize information density and scannability.
- Use tables when tabular data is the most appropriate representation.
- Keep row heights and spacing proportional.
- Align numeric values consistently.
- Avoid turning every data group into a card.
- Implement pagination or virtualization when appropriate.
- Provide clear sorting, filtering, and navigation.
- Avoid unnecessary visual noise.

## 6. Interaction and Behavior

- Every interactive element must perform its advertised action.
- Implement proper loading, empty, error, success, and disabled states.
- Provide clear feedback after user actions.
- Avoid unnecessary modals and confirmation dialogs.
- Use animations only to communicate meaningful state changes.
- Respect reduced-motion preferences.
- Never simulate functionality that does not actually exist.

## 7. Content

- Use concise, contextual, domain-specific language.
- Avoid generic marketing copy and AI-generated filler.
- Never use placeholder text in production-ready interfaces.
- Never fabricate business data.
- Make labels, buttons, tooltips, and error messages explicit.
- Empty states must explain what is missing and how to proceed.

## 8. Engineering Quality

- Inspect existing architecture before implementing anything.
- Reuse existing utilities, hooks, services, and components.
- Avoid duplicated logic and unnecessary dependencies.
- Avoid premature abstractions.
- Maintain strict typing.
- Never silence errors to make an implementation appear complete.
- Do not leave dead code, temporary hacks, or unfinished implementations.
- Follow established project conventions.
- Prioritize maintainability over cleverness.

## 9. Accessibility and Responsiveness

- Use semantic HTML.
- Support keyboard navigation.
- Maintain visible focus states.
- Provide accessible labels.
- Ensure appropriate color contrast.
- Do not rely exclusively on color to communicate information.
- Test responsive behavior across relevant viewport sizes.

## 10. Mandatory Self-Review

Before considering any implementation complete:

1. Inspect the result for generic AI-generated visual patterns.
2. Remove unnecessary decoration and complexity.
3. Verify consistency with the existing design system.
4. Validate all interactive behavior.
5. Check responsive layouts.
6. Verify loading, empty, error, and success states.
7. Review code quality and eliminate unnecessary abstractions.
8. Confirm that the implementation solves the actual business requirement.

## Final Rule

When choosing between a visually impressive solution and a simple, coherent, functional solution, prefer the latter.

The goal is not to make the interface look AI-generated but to make it look intentionally designed and professionally engineered.

Do not add complexity, decoration, or functionality merely because you can.

---

## Portfolio-specific interpretation (owner-approved context)

- **Sandbox vs. simulation.** Pix, card networks and GPS are implemented as real sandbox
  integrations inside the system (own processor, own state machine, own events). The UI labels
  the environment as "Sandbox" — that is a real feature, not faked functionality. Never show a
  button or screen whose backend does not exist.
- **Seed data.** Demo datasets are generated, clearly labeled as sample data in the UI/README,
  and never presented as real customers, revenue or metrics.
