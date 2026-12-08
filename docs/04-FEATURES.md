# Feature / sub-feature tree
```mermaid
mindmap
  root((CampusHaat))
    Accounts
      One account per type: student or teacher, delivery man, shop, admin
      Join chooser and a sign-up and sign-in page per type
      Same Gmail and phone allowed once per type
      One signed-in account per browser
      Register: profession, university for students and teachers
      Verify with ONE method: Google Authenticator or Gmail code, Gmail off by default
      Backup codes
      Profile photo, university change once in 30 days
      Deactivate, or ask the admin to delete
      Forgot password via any enabled method or a backup code
      Email claim, recovery without SMS
      NID KYC for delivery and shop only
      Onboarding tracker until a courier or shop is approved
      Lockout and rate limits
    Guests
      Browse, search, filter, product detail
      Job board teasers of public posts
      Gate card and login prompt
      Return to the same page and action
      Sitemap and link previews of products
    Marketplace
      Listings: book, instrument
      Condition, edition, ISBN, course code
      Photos: upload, reorder, gallery
      Filter: university, district, price, category
      My listings: pause, mark sold, duplicate, delete and restore, bulk, views
      Wishlist
      Cart grouped by seller
      Checkout: delivery or pickup
    Orders
      State machine
      Courier offers
      Fee payment TrxID
      Pickup ready message
      Status filters and progress on the list
      Reviews and ratings, Reviews I wrote
      Dispute with the time left shown
    Jobs
      Job / task / project
      Public / university / private
      Invite by username or email
      Saved searches
      Skill suggestions
      Proposals: edit, withdraw
      Poster's inbox: shortlist, decline, hire
      Proposals I sent
      Team projects
    Contracts
      Milestones: propose, agree
      Submit work with files
      Revision and approval
      Payment record and confirmation
      Disputes
      Close and mutual reviews
    Messenger (every account type)
      Direct chat with anyone, by people search (name + type + university)
      Message requests from strangers: accept, decline, block
      Support chat with the admin team
      Report to admin (footer button): category, message, screenshot link; queue with status, assignee and quick replies
      Order chat
      Contract chat
      System messages
      Replies (quote), emoji, photos
      Edit and delete own messages
      Sent, delivered and seen ticks
      Typing, presence, unread counts
      Mute, privacy settings (read receipts, online)
      Conversation search, in-thread search of loaded history
      Optimistic send, offline queue, reconnect catch-up
      Encrypted at rest (AES-256-GCM), WebSocket tickets
      WebSocket over Redis
      Block and report (several messages at once)
    Notifications
      In app
      Email
      Browser push
      Message digest
      Preferences
      Each notice opens the exact offer list, proposal, review or chat
      Report and support outcomes
    Search
      Bangla and English
      Typo tolerant
    Delivery console
      Availability toggle
      Area requests
      Offer fee and ETA
      My jobs
      Earnings
      Admin rules acknowledgement
    Shop console
      Order board with accept timer and pickup code
      Pick list and packing slip
      Stock edited in place, history, low-stock alerts
      CSV export and import with preview
      Sales, top items, returning customers
      Profile, approval status, public shop page
      Sales, stock and order overview
      Incoming orders
      Listings
      Ready message
    Admin
      Overview KPIs and charts
      KYC split view
      Delivery and shop account approvals
      Payment verify
      Payouts
      Orders and disputes
      Users block unblock reopen
      Reports
      Delivery rules
      Audit log
      Create admin
    Platform
      bn / en
      dark / light
      Account type skins and badge
      Cursor effects
      Reduce effects switch
      Installable app, offline shell
      Keyboard shortcuts help (students, admins)
      Help centre and policy pages
      Drafts of long forms, error screen
      Console dashboards, Ctrl K palette
```
Sub-feature checklists live in `../prompts/` acceptance criteria per phase.
