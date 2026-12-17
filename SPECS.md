# SPECS.md
# School Platform — Product Specification

## 1. Project Overview

A modern web application designed for a school environment.

The platform combines class schedules, interactive reaction games, and useful student-oriented functionality.

The primary goal is to provide students with a convenient place to check their schedules and enjoy short cognitive games.

The application must be easy to use, responsive, fast, and visually consistent.

---

## 2. Main Modules

### 2.1. Dashboard

The dashboard is the main entry point after authentication.

It should contain:
- Personalized greeting.
- Current date and day of the week.
- Upcoming lessons.
- Quick access to the schedule.
- Quick access to reaction games.

The dashboard should prioritize useful information over decorative elements.

### 2.2. Class Schedule

A dedicated section for viewing school schedules.

Required functionality:
- Weekly schedule.
- Daily schedule.
- Lesson names.
- Lesson start and end times.
- Classroom information.
- Teacher information.
- Current lesson indication.
- Next lesson indication.

Requirements:
- Clearly distinguish completed, current, and upcoming lessons.
- Make the schedule comfortable to view on mobile devices.
- Handle days without scheduled lessons.
- Handle missing or changed schedule information.

### 2.3. Reaction Games

A dedicated section containing three interactive games.

Each game must have:
- An introductory screen.
- Clear instructions.
- A start button.
- An active gameplay screen.
- A results screen.
- An option to play again.
- Responsive controls.

#### Game 1: Reaction Time

**Objective:** Measure how quickly a player responds to a visual signal.

Gameplay:
1. Display a preparation screen.
2. The player starts the test.
3. Wait for a randomized delay.
4. Display a visual signal.
5. The player must react as quickly as possible.
6. Measure the reaction time in milliseconds.
7. Display the result.

Requirements:
- Detect premature clicks.
- Prevent starting multiple simultaneous tests.
- Use accurate timing mechanisms.
- Display reaction time in milliseconds.
- Allow repeated attempts.
- Display the best result and average result within the current session.

#### Game 2: Memory Sequence

**Objective:** Test short-term visual memory.

Gameplay:
1. Display a sequence of colored elements or symbols.
2. Show the sequence to the player.
3. Hide or deactivate the sequence.
4. Ask the player to reproduce it in the correct order.
5. Compare the player's input with the original sequence.
6. Increase difficulty after successful rounds.
7. End the game when the player makes a mistake or reaches the defined limit.

Requirements:
- Gradually increase sequence length.
- Provide clear visual feedback.
- Indicate successful and unsuccessful attempts.
- Display the player's achieved level.
- Allow restarting the game.

#### Game 3: Target Focus

**Objective:** Test visual attention, accuracy, and response speed.

Gameplay:
1. Start a timed round.
2. Display targets in changing positions.
3. The player must identify and click the correct targets.
4. Targets should appear and disappear according to the game rules.
5. Track successful selections and mistakes.
6. End the round when the timer expires.

Requirements:
- Targets must be visually distinguishable.
- Avoid predictable target placement.
- Track accuracy.
- Track successful selections.
- Track missed targets where applicable.
- Display a final score and performance summary.
- Allow another attempt.

### 2.4. Game Results

Every game should display relevant results.

Examples:
- Reaction Time: reaction speed in milliseconds.
- Memory Sequence: highest completed level.
- Target Focus: score and accuracy.

Results should be easy to understand and visually presented without overwhelming the player.

Game statistics should initially be session-based.

Persistent statistics, leaderboards, and competitive features are not part of the current scope.

---

## 3. Navigation

The application should provide clear navigation between:
- Dashboard.
- Schedule.
- Games.

Navigation must be consistent across application pages.

On mobile devices, navigation should adapt to smaller screens.

---

## 4. User Experience

- Keep interactions intuitive.
- Provide clear feedback after actions.
- Display loading states where necessary.
- Display understandable error messages.
- Prevent accidental repeated actions.
- Avoid unnecessary confirmation dialogs.
- Ensure game instructions are understandable without external explanations.

---

## 5. Technical Requirements

- Web-based application.
- Responsive desktop, tablet, and mobile support.
- Modular and maintainable architecture.
- Reusable UI components.
- Proper handling of application state.
- Reliable timing for reaction-based games.
- Secure handling of user information.
- No unnecessary dependencies.

Use appropriate browser timing APIs for game mechanics.

Do not rely on CSS animation timing to calculate reaction results.

---

## 6. Data Handling

- Schedule information must be handled consistently.
- Missing schedule data must not break the interface.
- Game results must be calculated accurately.
- Session-based results must remain available during the current game session.
- Do not present fabricated statistics as real user results.

---

## 7. Accessibility

- Use semantic HTML.
- Support keyboard navigation where appropriate.
- Maintain readable text contrast.
- Provide accessible labels.
- Do not communicate important information through color alone.
- Respect reduced-motion preferences.

---

## 8. Performance

- Keep initial loading fast.
- Avoid unnecessary rendering.
- Optimize assets.
- Keep animations lightweight.
- Ensure games remain responsive during active gameplay.
- Avoid unnecessary network requests.

---

## 9. Out of Scope

The following features are intentionally excluded from the current version:

- Schedule notifications.
- Personal statistics history.
- School announcements.
- Leaderboards.
- Multiplayer games.
- Competitive rankings.
- Additional educational games.
- Achievement systems.
- Rewards and virtual currencies.

These features may be considered in future versions but must not be implemented without approval.

---

## 10. Development Principles

- Implement only the functionality described in this specification.
- Do not invent additional features.
- Do not introduce unnecessary complexity.
- Keep the code organized.
- Prioritize reliability and usability.
- Follow DESIGN.md for all visual decisions.
- Follow ANTISLOP.md to avoid generic AI-generated design patterns.

---

## 11. Final Product Goal

Deliver a polished school web application that combines a useful class schedule with three enjoyable cognitive games.

The application should feel professional, friendly, responsive, and easy to navigate.

**Build only what is specified. Quality over quantity.**
