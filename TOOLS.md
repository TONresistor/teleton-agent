# Tools — 152 total

## Telegram — Messaging (15)

| Tool | Description |
|------|-------------|
| `telegram_send_message` | Send text or one native Rich Message with structured blocks, media, documents, and URL/copy buttons |
| `telegram_edit_message` | Modify a message with the same text or Rich Message structure |
| `telegram_delete_message` | Delete messages from a chat |
| `telegram_forward_message` | Forward messages to another chat |
| `telegram_quote_reply` | Reply to a specific excerpt within a message |
| `telegram_get_replies` | Fetch all replies in a message thread |
| `telegram_search_messages` | Search messages by text query within one chat |
| `telegram_search_global` | Search live messages across all account chats |
| `telegram_search_posts` | Search posts across public Telegram channels |
| `telegram_schedule_message` | Queue a message for delayed delivery |
| `telegram_get_scheduled_messages` | List pending scheduled messages |
| `telegram_delete_scheduled_message` | Cancel scheduled messages |
| `telegram_send_scheduled_now` | Send scheduled messages immediately |
| `telegram_pin_message` | Pin a message in a chat |
| `telegram_unpin_message` | Unpin a message or all messages |

## Telegram — Chats (14)

| Tool | Description |
|------|-------------|
| `telegram_get_dialogs` | List all conversations with unread counts |
| `telegram_get_history` | Retrieve message history from a chat |
| `telegram_get_chat_info` | Get detailed info about a chat/group/channel/user |
| `telegram_mark_as_read` | Mark messages as read |
| `telegram_join_channel` | Join a channel or group, or add a channel to News with `forNews` |
| `telegram_leave_channel` | Leave a channel or group |
| `telegram_get_news_feed` | Read Telegram News or search the For You feed with `query` |
| `telegram_set_channel_news` | Add or remove a channel from the News feed |
| `telegram_create_channel` | Create a new channel or megagroup |
| `telegram_edit_channel_info` | Edit channel/group title and description |
| `telegram_invite_to_channel` | Invite users to a channel or group |
| `telegram_get_admined_channels` | List channels where you have admin rights |
| `telegram_check_channel_username` | Check if a username is available for a channel |
| `telegram_set_channel_username` | Set or remove a channel's public username |

## Telegram — Contacts (6)

| Tool | Description |
|------|-------------|
| `telegram_get_user_info` | Inspect a user profile by username or ID |
| `telegram_check_username` | Resolve @username to entity; check availability |
| `telegram_get_common_chats` | Find shared groups/channels with a user |
| `telegram_block_user` | Block a user |
| `telegram_get_blocked` | List blocked users |
| `telegram_get_wallet_address` | Look up a Telegram-linked wallet address. Use `user: "requester"` for the sender. |

## Telegram — Groups (7)

| Tool | Description |
|------|-------------|
| `telegram_get_me` | Fetch your own account profile |
| `telegram_get_participants` | List participants of a group or channel |
| `telegram_kick_user` | Kick a user from a group |
| `telegram_ban_user` | Ban a user from a group |
| `telegram_unban_user` | Unban a user from a group |
| `telegram_create_group` | Create a new group chat |
| `telegram_set_chat_photo` | Set or delete a group/channel photo |

## Telegram — Media (7)

| Tool | Description |
|------|-------------|
| `telegram_send_photo` | Send a photo from a local file |
| `telegram_send_voice` | Send a voice message (file or TTS) |
| `telegram_send_sticker` | Send a sticker via pack or local file |
| `telegram_send_gif` | Send a GIF via search or local file |
| `telegram_download_media` | Download media from a message |
| `vision_analyze` | Analyze an image using the vision LLM |
| `telegram_transcribe_audio` | Transcribe voice/audio to text |

## Telegram — Memory (5)

| Tool | Description |
|------|-------------|
| `memory_write` | Save to agent memory (core, persistent, daily) |
| `memory_read` | Read agent memory |
| `memory_search` | Search memory/knowledge by keyword |
| `session_search` | Search stored session messages by keyword |
| `session_read_context` | Read messages around a `session_search` match in the same chat |

## Telegram — Interactive (5)

| Tool | Description |
|------|-------------|
| `telegram_create_poll` | Create a poll |
| `telegram_create_quiz` | Create a quiz (poll with correct answer) |
| `telegram_reply_keyboard` | Send a custom reply keyboard |
| `telegram_react` | Attach an emoji reaction to a message |
| `telegram_send_dice` | Roll an animated dice/game |

## Telegram — Folders (3)

| Tool | Description |
|------|-------------|
| `telegram_get_folders` | List all chat folders |
| `telegram_create_folder` | Create a new chat folder |
| `telegram_add_chat_to_folder` | Add a chat to a folder |

## Telegram — Profile (4)

| Tool | Description |
|------|-------------|
| `telegram_update_profile` | Update your name and bio |
| `telegram_set_bio` | Set your bio (max 70 chars) |
| `telegram_set_username` | Set your @username |
| `telegram_set_personal_channel` | Set personal channel on profile |

## Telegram — Stickers (4)

| Tool | Description |
|------|-------------|
| `telegram_search_stickers` | Search sticker packs by keyword/emoji |
| `telegram_search_gifs` | Search GIFs via @gif bot |
| `telegram_get_my_stickers` | List installed sticker packs |
| `telegram_add_sticker_set` | Install a sticker pack |

## Telegram — Stars (2)

| Tool | Description |
|------|-------------|
| `telegram_get_stars_balance` | Get your Stars balance |
| `telegram_get_stars_transactions` | Get Stars transaction history |

## Telegram — Gifts (16)

| Tool | Description |
|------|-------------|
| `telegram_get_available_gifts` | Browse Star Gift catalog |
| `telegram_get_available_gifts_bot` | Browse the Star Gift catalog in bot mode |
| `telegram_get_my_gifts` | Get received Star Gifts |
| `telegram_get_user_gifts` | List gifts publicly displayed on a user's profile via the Bot API |
| `telegram_set_collectible_price` | Price a collectible on resale marketplace |
| `telegram_search_gifts` | Search listed or unlisted gifts by collection and attributes. Filter unlisted gifts by number or offer eligibility. Includes pagination and estimated USD change over seven days when available. |
| `telegram_buy_resale_gift` | Buy a collectible from resale marketplace |
| `telegram_set_gift_status` | Set a collectible as emoji status |
| `telegram_get_collectible_info` | Get Fragment collectible info |
| `telegram_get_unique_gift` | Look up a unique NFT gift by slug, including its estimated seven-day USD change when available. |
| `telegram_get_unique_gift_value` | Appraise a unique NFT gift |
| `telegram_send_gift_offer` | Send a buy offer on a unique NFT gift |
| `telegram_resolve_gift_offer` | Accept or decline a gift offer |
| `telegram_buy_onchain_gift` | Buy an on-chain gift within the owner-approved budget. |
| `telegram_manage_onchain_gift_sale` | Change the price of an on-chain gift sale or cancel it. |
| `telegram_manage_onchain_gift_offer` | Create, accept, decline or cancel an on-chain gift offer. |

## Telegram — Wallet (8)

Requires a linked Telegram Wallet in user mode.

| Tool | Description |
|------|-------------|
| `telegram_wallet_get_state` | Read your Telegram Wallet address, public key, raw balance and availability. |
| `telegram_wallet_get_transactions` | Read paginated Telegram Wallet history. Amounts and fees are raw protocol units. |
| `telegram_wallet_get_transactions_by_ids` | Look up transactions by their Telegram transaction IDs. |
| `telegram_wallet_get_transactions_by_hash` | Look up submitted wallet transactions by message hash. |
| `telegram_wallet_get_nfts` | List NFTs held by your Telegram Wallet. |
| `telegram_wallet_get_gasless_info` | Read gasless transfer availability, limits and relayer details. |
| `telegram_wallet_get_existing_balance` | Read the Walt balance indicator and link. |
| `telegram_wallet_send_transfer` | Submit an owner-approved TON transfer. For “send me,” resolve the requester’s linked wallet before confirming. |

## Telegram — Stories & Tasks (3)

| Tool | Description |
|------|-------------|
| `telegram_send_story` | Post a disappearing story |
| `telegram_create_scheduled_task` | Schedule a one-off task or use `recurrence` for daily or interval runs |
| `telegram_manage_scheduled_tasks` | List, reschedule, pause temporarily or indefinitely, resume, or cancel your recurring tasks. Check history and retry failed runs in the original chat (user mode, admin only). |

## Telegram — Bot (1)

| Tool | Description |
|------|-------------|
| `telegram_send_buttons` | Send inline keyboard buttons (bot mode) |

## TON Blockchain (15)

| Tool | Description |
|------|-------------|
| `ton_get_address` | Get your TON wallet address |
| `ton_get_balance` | Check GRAM by TON `address` or Telegram `user` (user mode only). Use `user: "requester"` for the sender. Omit both for the agent wallet. |
| `ton_price` | Fetch TON/USD market price |
| `ton_send` | Transfer TON to an address |
| `ton_get_transactions` | Fetch tx history for an address |
| `ton_my_transactions` | List your recent transactions |
| `ton_chart` | Display price chart for TON or a jetton |
| `nft_list` | Browse NFTs owned by a wallet |
| `jetton_send` | Transfer jetton tokens |
| `jetton_balances` | List all jetton balances |
| `jetton_info` | Look up jetton contract metadata |
| `jetton_price` | Fetch jetton spot price |
| `jetton_holders` | List top jetton holders |
| `jetton_history` | Fetch jetton market analytics |
| `dex_quote` | Compare DEX swap quotes (STON.fi vs DeDust) |

## TON DNS (8)

| Tool | Description |
|------|-------------|
| `dns_check` | Check .ton domain status |
| `dns_auctions` | List active .ton domain auctions |
| `dns_resolve` | Resolve .ton domain to wallet address |
| `dns_start_auction` | Start auction for unminted .ton domain |
| `dns_bid` | Place bid on .ton domain auction |
| `dns_link` | Link wallet to .ton domain |
| `dns_unlink` | Remove wallet link from .ton domain |
| `dns_set_site` | Set TON Site (ADNL) record |

## STON.fi DEX (5)

| Tool | Description |
|------|-------------|
| `stonfi_swap` | Execute a token swap |
| `stonfi_quote` | Get swap price quote |
| `stonfi_search` | Search jettons by name/symbol |
| `stonfi_trending` | Get trending jettons |
| `stonfi_pools` | List liquidity pools |

## DeDust DEX (5)

| Tool | Description |
|------|-------------|
| `dedust_swap` | Execute a token swap |
| `dedust_quote` | Get swap price quote |
| `dedust_pools` | List liquidity pools |
| `dedust_prices` | Get real-time token prices |
| `dedust_token_info` | Get token info by address/symbol |

## Trading Journal (3)

| Tool | Description |
|------|-------------|
| `journal_log` | Log a business operation with reasoning |
| `journal_query` | Query journal with filters and P&L summary |
| `journal_update` | Update entry with outcome/P&L/tx_hash |

## Workspace (6)

| Tool | Description |
|------|-------------|
| `workspace_list` | List files in workspace |
| `workspace_read` | Read a workspace file |
| `workspace_write` | Write a workspace file |
| `workspace_delete` | Delete a workspace file |
| `workspace_info` | Get workspace structure and usage |
| `workspace_rename` | Rename or move a workspace file |

## Web (2)

| Tool | Description |
|------|-------------|
| `web_search` | Search the web |
| `web_fetch` | Fetch and extract readable text from a URL |

## Bot Inline (1)

| Tool | Description |
|------|-------------|
| `bot_inline_send` | Send an inline bot result into a chat |

## Tool Search (2)

| Tool | Description |
|------|-------------|
| `tool_search` | Find tools by capability |
| `tool_result_read` | Read a stored tool result |

## Exec — System (4, optional)

| Tool | Description |
|------|-------------|
| `exec_run` | Execute a bash command on the host |
| `exec_install` | Install packages (apt/pip/npm/docker) |
| `exec_service` | Manage systemd services |
| `exec_status` | Get server status (disk/RAM/CPU/uptime) |

## TON Proxy (1, optional)

| Tool | Description |
|------|-------------|
| `ton_proxy_status` | Check whether the TON Proxy is running |
