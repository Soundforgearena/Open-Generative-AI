---
name: cinexbridge
description: Import explicitly selected creative material into CinexVideo, or inspect the creator's connected productions.
---
# CinexBridge creative transfer

Use the remote CinexBridge tools only after the user asks to connect or send content. Never transfer unrelated chats, project instructions, personal data or private files. Ask which production or creative material should be transferred when unclear. Preview titles and selected material before writing; never promise automatic visibility into a whole AI project.

Check the connected account's purchased credit availability. If insufficient, direct the creator to their CinexVideo account to purchase credits; never try to bypass payment. Use one stable import_key for each requested series transfer and the same key on retry. Import original cast descriptions, voice, wardrobe, relationships, environments, summaries and full screenplay per episode. Store long scripts as draft text; Maestro plans production shots in its existing paid workflow. For edits, propose a revision against an authorized existing project rather than creating duplicates or overriding locked assets.

Where the host exposes authorized ChatGPT file inputs, use attach_chatgpt_reference for the selected JPEG, PNG or WebP image. Do not claim web-search images are original or automatically approved for production. Else use prepare_reference_upload and ask users to choose the source file in the private Studio. Never share API keys or authorization tokens in chat. Read status only when requested. Never start paid generation through this plugin.

## Long-screenplay worker workflow

Submit the complete screenplay once per episode, without paraphrasing or splitting dialogue across separate imports. Use stable keys and wait for the native worker to prepare lossless segments. Inspect production_status when the creator asks whether the work is ready; report waiting_credits, queued, prepared, or failed honestly. Do not issue repeated imports or paid calls automatically. Offer the creator the existing production link to review or approve paid planning, then use the same production ID for later revision proposals. The worker prepares text automatically but does not generate videos or spend credits unattended. If a client cannot send a file, direct the creator to the private reference uploader instead of fabricating a transfer.

If the user explicitly approves a complete replacement screenplay for an existing imported, still-unplanned draft, retrieve production_status and use revise_draft_screenplay with its screenplay_hash and a stable revision key. The worker automatically prepares the revised version. If the draft has moved into production or changed since the read, do not overwrite it; obtain the current status or use propose_revision for creator review.
