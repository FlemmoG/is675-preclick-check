# Presenter script (about 75 seconds)

**Before you start:** Campus Mail open at `http://localhost:4675/#/demo`, side panel open, Settings →
Step-by-step reveal **on**, Large text **on**. Press **Restart scenario** (or `R`) to get the opening scene.
Advance with **Next** in the panel or `Alt+Shift+N` from anywhere.

---

**[Opening scene: the IT Service Desk email is open, results hidden.]**
"Here's an email many of us could get this week. It's fictional. It asks you to renew your
single sign-on session before 5 PM. It's polite, there are no typos, and it mentions systems we really use.
**Would you open the link?**"
*(Pause. Take two or three answers.)*

**[Next → email score]**
"Our prototype first scores the email text. This is an illustrative score of 0.31, below its
illustrative threshold of 0.5. If we only looked at the email, this message would get through."

**[Next → destination score + static preview]**
"It also checks where the link goes, without opening it. The destination's illustrative score is
0.87, above its threshold. This is a static local mock-up of the fictional page: a sign-in form on a
look-alike domain."

**[Next → warning beside the link]**
"So the warning appears right next to the link, before anyone clicks."

**[Next → comparison]**
"The two checks disagree, and that's the point: the destination check catches what the email check misses.
One caveat: these numbers are illustrative. **We trained and tested the email models and the website models
separately, on two different datasets that don't contain the same messages, so we can't say how
accurate the combined system would be.** This shows how a product could use both."

---

*If someone asks where the numbers come from:* "This demo uses the Demo Model's preset values.
Our measured results are in the next section." (Then show **Imported model predictions** or the results slides.)
