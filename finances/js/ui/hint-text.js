// The wording of every hover hint, in one place. Keep it in step with the rules in
// src/definitions.py and the "How every number is calculated" section of the guide.
// Elements opt in with data-hint="<key>"; money hints get an hours-mode note added automatically.
// scope "charts": follows the "In charts" choices; scope "ynab": YNAB's own figure, unaffected by them.
// While any transactions are left out, hints mention it accordingly.

export const HINTS = {
  // ---------------------------------------------------------------- Overview tiles
  networth: { scope: "ynab", money: true, text: "Every open account added together: budget accounts, investment/tracking accounts, minus credit cards and loans. Straight from the balances YNAB reports." },
  cash: { scope: "ynab", money: true, text: "Balances of your budget accounts that aren't credit cards: checking, savings, cash. Investment accounts aren't included." },
  debt: { scope: "ynab", money: true, text: "All open accounts with a negative balance (credit cards, loans) added together. Card balances you'll pay off this month still count." },
  income_month: { scope: "charts", money: true, text: "Take-home money categorized to Ready to Assign this month so far. Paycheck deductions (401k, HSA) aren't in it; starting balances and balance corrections are left out." },
  spending_month: { scope: "charts", money: true, text: "What you spent from budget accounts this month so far, refunds subtracted. Transfers, investing and credit card payments don't count." },
  left_month: { scope: "charts", money: true, text: "Income minus spending this month so far. Money you moved into investments is still in here, because investing is saving, not spending." },
  rta: { scope: "ynab", money: true, text: "YNAB's Ready to Assign for this month: money you have that isn't assigned to a category yet. Zero is the goal; negative means more is assigned than you have." },
  aom: { scope: "ynab", text: "YNAB's Age of Money: roughly how many days, on average, money sits in your accounts before you spend it. Higher means more of a buffer between earning and spending." },

  // ---------------------------------------------------------------- Chart titles
  cashflow_chart: { scope: "charts", text: "Income is take-home pay; spending is categorized outflows minus refunds. Transfers, credit card payments and investing aren't spending. The last column is this month so far; its dashed outline is where spending is heading if the rest of the month goes the way your typical month does. Investing is in the table below and on the Trends tab." },
  overhead_chart: { scope: "charts", text: "Every purchase is paid off in equal daily slices starting the day after you buy it. The number of days grows with the square root of the price (3 × √dollars: $5 lasts 7 days, $100 lasts 30, $1,000 about 95), so a big purchase weighs more each day and lasts longer. Overhead for a day is every slice due that day added up. Bills (charges the recurring rule finds) are each spread until the next one and shown as the line underneath. A refund, resale or payback categorized to the spending category pays down what's still owed there, starting with a purchase its memo names. The dotted line is the days ahead if you buy nothing more; the dashed line is your average daily take-home over the last 90 days." },
  networth_chart: { scope: "ynab", text: "Growth shows how much your net worth has changed since the first month in the range, leaving out the starting balances of accounts you added to YNAB along the way: adding an account makes the total jump without making you richer. Total shows every open account added together, with those months circled. Month-end balances are rebuilt from today's balances and your transaction history." },
  leftover_chart: { scope: "charts", text: "Take-home income minus spending, month by month. Money you invested counts as left over, since investing is saving. Red columns are months you spent more than you earned. The dashed line is the average of the complete months." },
  savings_chart: { scope: "charts", text: "(take-home income − spending + payroll and employer contributions) ÷ (take-home income + those contributions). Paycheck deductions never reach your take-home pay, so they're added to both sides. The heavy line takes each month together with the two before it, which evens out one odd month; the faint line is each month alone; the dashed line is the whole period." },
  invested_chart: { scope: "charts", text: "New money into your investment accounts: from your budget or bank (you), from paycheck deductions such as 401k and HSA (payroll), and from your employer. Buying funds inside an account, dividends and market changes aren't counted." },
  spent_vs_assigned: { scope: "charts", text: "Columns are what you spent in this category each month, from your transactions. The short black bar is what you assigned to it in YNAB that month, so a column poking above its bar is a month the plan fell short. The dashed line is the average of the complete months." },

  // ---------------------------------------------------------------- This month's budget (YNAB's numbers)
  budget_assigned: { scope: "ynab", money: true, text: "Total assigned to your budget categories this month, as in YNAB. Your own leftover category (\"Ready To Assign\") and credit card payment categories aren't included." },
  budget_spent: { scope: "ynab", money: true, text: "YNAB's category activity this month, so it includes money moved into investment categories. That's why it can be higher than the Spending this month tile, which leaves investing out." },
  budget_available: { scope: "ynab", money: true, text: "What's left to spend in your budget categories right now (YNAB's Available), including amounts carried over from earlier months." },

  // ---------------------------------------------------------------- Trends tiles
  avg_income: { scope: "charts", money: true, text: "Average take-home income per complete month in the selected range. The current month isn't counted because it isn't finished." },
  avg_spending: { scope: "charts", money: true, text: "Average spending per complete month in the range: categorized outflows minus refunds, without transfers or investing." },
  avg_invested: { scope: "charts", money: true, text: "Average new money into investment accounts per complete month: from your budget and bank, from payroll (401k, HSA) and from your employer. Market gains and buying funds inside an account don't count." },
  savings_rate: { scope: "charts", text: "(take-home income − spending + payroll and employer contributions) ÷ (take-home income + those contributions), over complete months. Paycheck deductions are added to both sides because they never reach your take-home pay." },
  heat_avg: { scope: "charts", money: true, text: "Average spending per complete month in the range for this row, including months with nothing spent." },
  heat_trend: { scope: "charts", text: "Average of the last 3 complete months vs the 3 before them. Shown only when the earlier average is at least $10, so tiny amounts don't produce huge percentages." },

  // ---------------------------------------------------------------- Category tiles
  cat_this_month: { scope: "charts", money: true, text: "Spent in this category this month so far, from your transactions (refunds subtracted). The smaller line is what's assigned to it in YNAB." },
  cat_available: { scope: "ynab", money: true, text: "YNAB's Available for this category right now, including anything carried over from earlier months. Negative means overspent." },
  cat_last_month: { scope: "charts", money: true, text: "Spent in this category last month, from your transactions." },
  cat_average: { scope: "charts", money: true, text: "Average spent per complete month in the selected range, counting months with nothing spent." },
  cat_median: { scope: "charts", money: true, text: "The middle month: half the months were below this, half above. Unlike the average, one unusually big month barely moves it." },
  cat_highest: { scope: "charts", money: true, text: "The single most expensive complete month in the selected range." },
  cat_trend: { scope: "charts", text: "Average of the last 3 complete months vs the 3 before them. Needs 6 complete months and at least $10 a month before." },

  // ---------------------------------------------------------------- Planner
  plan_income: { money: true, text: "What you expect to earn per month, take-home. Starts at your average for the look-back period; type over it to plan with a different number. Saved in this browser." },
  plan_total: { money: true, text: "All the amounts in the Your plan column added together." },
  plan_left: { money: true, text: "Expected income minus your planned total. Negative means the plan spends more than you expect to earn." },
  plan_vs_assigned: { money: true, text: "Your planned total minus what's assigned in YNAB this month: how much more you'd need to assign to follow the plan." },
  col_assigned: { scope: "ynab", money: true, text: "Assigned to this category in YNAB this month." },
  col_spent: { scope: "charts", money: true, text: "YNAB's activity for this category this month so far (includes moves into investment categories)." },
  col_last: { scope: "charts", money: true, text: "YNAB's activity for this category in the last complete month." },
  col_average: { scope: "charts", money: true, text: "Average monthly activity over the look-back period, counting months with nothing spent." },
  col_typical: { scope: "charts", money: true, text: "The median month over the look-back period: robust to one unusual month." },
  col_highest: { scope: "charts", money: true, text: "The biggest month in the look-back period." },
  col_plan: { scope: "charts", money: true, text: "Your plan. Starts from the column you chose under Suggest from (rounded if that box is ticked); type over it to make it yours. Saved in this browser." },
  col_plan_diff: { money: true, text: "Your plan minus what's assigned this month. A + means you'd need to assign more." },

  // ---------------------------------------------------------------- Transactions summary (for the current filters)
  tx_in_charts: { text: "Uncheck a transaction to leave it out of charts and averages, for example a big one-off purchase. It stays in YNAB, your balances and net worth. Check it again to bring it back; your choice is saved." },
  tx_count: { text: "How many transaction lines match the filters. Split transactions count once per part." },
  tx_in: { money: true, text: "Everything coming in among the matching lines (positive amounts), including refunds and transfers in, if your filters include them. Includes transactions left out of charts unless the In charts filter says otherwise." },
  tx_out: { money: true, text: "Everything going out among the matching lines (negative amounts), shown as a positive number. Includes transactions left out of charts unless the In charts filter says otherwise." },
  tx_net: { money: true, text: "Money in minus money out for the matching lines. Includes transactions left out of charts unless the In charts filter says otherwise." },
};
