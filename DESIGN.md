# DESIGN.md
# Visual Design & Motion Guidelines

## 1. Design Philosophy

Create a modern, polished, friendly and professional school web application.

The interface should feel alive without being visually overwhelming.

The design must be:
- Clean and structured.
- Calm and comfortable for extended use.
- Modern without chasing every design trend.
- Friendly for students and teachers.
- Consistent across all pages.
- Visually interesting without unnecessary decoration.

**The goal is subtle personality, not visual overload.**

## 2. Visual Style

Prefer:
- Clean layouts.
- Balanced whitespace.
- Clear visual hierarchy.
- Subtle borders.
- Soft, restrained shadows.
- Carefully selected accent colors.
- Consistent spacing.
- Simple and recognizable icons.

Avoid:
- Excessive gradients.
- Purple as the automatic primary color.
- Glassmorphism everywhere.
- Unnecessary glowing effects.
- Huge decorative backgrounds.
- Excessive rounded cards.
- Random floating decorations.
- Overcomplicated layouts.

Do not make the application look like a generic AI-generated SaaS dashboard.

## 3. Typography

Typography must be comfortable and readable.

Rules:
- Use modern, professional fonts.
- Prefer regular and medium font weights.
- Use bold typography only where necessary.
- Avoid excessive italic text.
- Never use decorative cursive fonts for the main interface.
- Maintain consistent heading sizes.
- Pay attention to line height and readability.

Typography should support the interface, not dominate it.

## 4. Color System

Choose a coherent palette suitable for an educational platform.

- Use neutral backgrounds.
- Use one primary accent color.
- Use secondary colors for statuses and categories.
- Keep text contrast accessible.
- Use colors consistently across components.

Do not use multiple gradients or random accent colors.

## 5. Animations & Motion

Animations are encouraged, but must remain subtle and purposeful.

### Page transitions
- Smooth transitions between pages.
- Subtle fade-in or slight vertical movement.
- Avoid long loading transitions.
- Never delay navigation unnecessarily.

### Interactive elements
- Buttons should have subtle hover and pressed states.
- Cards may slightly change elevation or background on hover.
- Interactive elements should respond naturally.
- Inputs should have smooth focus transitions.

### Modals and dialogs
- Gentle fade and scale animations.
- Smooth opening and closing.
- Avoid dramatic zoom effects.

### Lists and content
- Optional subtle staggered entrance animations.
- Avoid animating every individual element unnecessarily.

### Loading states
- Use skeleton loaders where appropriate.
- Use subtle progress indicators.
- Avoid excessive spinning animations.

### Motion restrictions
- No constant floating animations.
- No excessive bouncing.
- No spinning decorations.
- No animated backgrounds that distract from content.
- No unnecessary parallax.
- No dozens of simultaneous animations.

Prefer CSS transitions and lightweight animations.

Respect `prefers-reduced-motion`.

## 6. Microinteractions

Small details make the application feel polished.

Examples:
- Button feedback when clicked.
- Smooth checkbox animations.
- Subtle success indicators.
- Animated progress bars.
- Gentle notification appearance.
- Smooth tab switching.
- Interactive reaction-test feedback.

Microinteractions should provide useful feedback, not merely decoration.

## 7. Responsive Design

The application must work on:
- Desktop.
- Tablets.
- Mobile phones.

Mobile layouts must be intentionally adapted rather than simply compressed.

Ensure:
- No horizontal overflow.
- Comfortable touch targets.
- Readable typography.
- Proper spacing.
- Usable navigation.

## 8. Accessibility

- Maintain sufficient color contrast.
- Support keyboard navigation.
- Use semantic HTML.
- Provide accessible labels.
- Respect reduced-motion preferences.
- Do not communicate important information through color alone.

## 9. Performance

- Keep animations lightweight.
- Prefer CSS over unnecessary JavaScript animation libraries.
- Avoid unnecessary dependencies.
- Prevent layout shifts.
- Optimize images and assets.
- Keep interactions responsive.

## 10. Final Rule

The interface should feel smooth, calm, and thoughtfully designed.

Animations should make the experience more enjoyable, not more complicated.

**Make it feel alive, not overloaded.**
