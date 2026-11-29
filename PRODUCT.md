# CCIS Mentor demo

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The creator and visitors testing the CCIS CodeHub programming mentor, including students.

## Product Purpose

A separate Vercel chat demo for the saved CCIS Mentor GGUF model attached to a Kaggle GPU notebook. The user confirmed this is separate from the existing CodeHub platform.

## Capabilities and Constraints

Chat with streaming replies, conversation history, stop, new chat, Markdown and code, and an optional generated approach summary. Model inference runs in Kaggle, not on the laptop or Vercel. The notebook session and tunnel must remain active; this is not an always-on hosting service. Credentials stay in Kaggle Secrets and Vercel server environment variables.

The user also supplied the TUFFUI coding agent screen. Its separate coding workspace supports Ask, Plan, and Act, proposed file changes with explicit apply/discard, browser file editing/import/export, local checkpoints, JavaScript console execution, and static HTML/CSS preview. It has no GitHub-write or shell execution tools.

## Brand Commitments

Use the user's attached MIT-licensed TUFFUI AIChat screen and its component system. Preserve its layout and interaction model. The product name is CCIS CodeHub Mentor. Mark Renier B. Fostanes created the platform and studies at Surigao del Norte State University. Do not invent university endorsement.

The standalone interface displays the name **AI Mentor**. Its default is dark mode, with a remembered light/dark switch. Use the platform's official C logo for the assistant and app icon. Hide model quantization labels from the interface and embed the Thinking control in the composer.

## Evidence on Hand

User-saved Kaggle GGUF Q4_K_M and Q5_K_M model variations, working Kaggle notebook inference, and the attached TUFFUI screen source. Model responses may contain mistakes; no quality or benchmark guarantee is part of the demo.
