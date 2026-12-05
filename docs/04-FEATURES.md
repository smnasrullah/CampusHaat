# Feature / sub-feature tree
```mermaid
mindmap
  root((CampusHaat))
    Accounts
      Register: profession, university
      Verify with ONE method: Google Authenticator or Gmail code, Gmail off by default
      Backup codes
      Forgot password via any enabled method or a backup code
      Email claim, recovery without SMS
      NID KYC
      Lockout and rate limits
    Guests
      Browse, search, filter, product detail
      Job board teasers of public posts
      Gate card and login prompt
      Return to the same page and action
      Sitemap and link previews of products
      Limited mode until the NID is approved
    Marketplace
      Listings: book, instrument
      Condition, edition, ISBN, course code
      Photos: upload, reorder, gallery
      Filter: university, district, price, category
      Wishlist
      Cart grouped by seller
      Checkout: delivery or pickup
    Orders
      State machine
      Courier offers
      Fee payment TrxID
      Pickup ready message
      Reviews and ratings
      Dispute
    Jobs
      Job / task / project
      Public / university / private
      Invite by username or email
      Saved searches
      Skill suggestions
      Proposals: edit, withdraw
      Team projects
    Contracts
      Milestones: propose, agree
      Submit work with files
      Revision and approval
      Payment record and confirmation
      Disputes
      Close and mutual reviews
    Chat
      Order chat
      Contract chat
      System messages
      WebSocket over Redis
      Presence and typing
      Unread counts
      Photos
      Block and report
    Notifications
      In app
      Email
      Browser push
      Message digest
      Preferences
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
      Incoming orders
      Listings
      Ready message
    Admin
      KYC queue
      Role approvals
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
      Role skins
      Cursor effects
      Reduce effects switch
      Installable app, offline shell
      Admin keyboard shortcuts
```
Sub-feature checklists live in `../prompts/` acceptance criteria per phase.
