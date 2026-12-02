# Message labels

Open a message and select the tag icon in the reader toolbar. Enter a label and select **Add label**. Select a label’s remove button to remove it from that message.

In an inbox, enter the exact label in **Filter by label** and select **Apply**. The filter works with search, read status, sorting, and pagination. To clear it, empty the label field and select **Apply** again, or use **Clear search and filters**. Saved views keep their existing search, read status, and sort fields.

Labels are private to your signed-in account, including when multiple accounts can read the same inbox. Each message supports up to ten labels per account. Label names are case-sensitive and can include up to 40 letters, numbers, spaces, dots, hyphens, or underscores. Start each name with a letter or number.

Labels are removed when the message is deleted or expires. Deleting an account removes access to its labels immediately. Its stored labels are cleaned up with the associated messages.

## Automatic labeling

In **Settings → Message rules**, enter an inbox address, a label, and the sender or subject text to match. Rules use case-insensitive literal substring matching. Sender text includes the name and address shown in the From header. When you enter both conditions, both must match. Each condition supports up to 120 characters.

Select **Test rule** to check the latest 100 stored messages in that inbox. The test shows the number of matches and up to 10 sample subjects and senders. Select **Save and enable** to label matching messages as they arrive. Testing leaves messages unchanged. You can save up to 20 rules per account.

Use **Disable**, **Enable**, or **Delete** next to a saved rule. Labels already added remain on the message until you remove them or the message expires. A rule applies its label only for your account and within the ten-label limit per message. Rules only run while your account has access to the inbox.

## Label recent mail in bulk

Select **Apply to recent mail** beside a saved rule to apply it to matching messages among the latest 100 stored in the inbox. This works for enabled and disabled rules. Each account can have one pending bulk change.

Select **Undo bulk labeling** to remove labels added by that batch. Undo preserves pre-existing labels, labels you explicitly add later, and other accounts' labels. Select **Keep changes** when you no longer need to undo that batch. The choice stays available after reloading Settings or deleting the rule.
