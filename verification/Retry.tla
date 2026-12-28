---- MODULE Retry ----
EXTENDS Naturals
VARIABLES live, included, status, tries, paid, observed, details, memory
vars == <<live, included, status, tries, paid, observed, details, memory>>
Init == /\ live=TRUE /\ included="none" /\ status="built" /\ tries=0 /\ paid=0
        /\ observed={} /\ details=FALSE /\ memory=TRUE
Open == status \in {"built","pending","unknown"}
\* One immutable envelope per intent. A dropped first request leaves Built unchanged.
Relay == /\ live /\ memory /\ status \in {"built","unknown"} /\ tries<3
         /\ tries'=tries+1 /\ status'="pending"
         /\ UNCHANGED <<live,included,paid,observed,details,memory>>
Reload == /\ memory /\ memory'=FALSE
          /\ UNCHANGED <<live,included,status,tries,paid,observed,details>>
\* An inconclusive lookup after the grace window can miss a real inclusion.
Timeout == /\ status="pending" /\ status'="unknown"
           /\ UNCHANGED <<live,included,tries,paid,observed,details,memory>>
Include == /\ tries>0 /\ live /\ included="none" /\ included' \in {"confirmed","failed"}
           /\ paid'=paid + (IF included'="confirmed" THEN 1 ELSE 0) /\ UNCHANGED <<live,status,tries,observed,details,memory>>
Close == live /\ live'=FALSE /\ UNCHANGED <<included,status,tries,paid,observed,details,memory>>
\* Providers can lag indefinitely. Assume an indexed post-expiry ledger is truthful.
Absence == /\ Open /\ ~live /\ included="none"
           /\ \E p \in {1,2}: observed'=observed \cup {p}
           /\ UNCHANGED <<live,included,status,tries,paid,details,memory>>
Expire == /\ Open /\ observed={1,2} /\ status'="expired"
          /\ UNCHANGED <<live,included,tries,paid,observed,details,memory>>
Observe == /\ Open /\ included # "none" /\ status'=included
           /\ UNCHANGED <<live,included,tries,paid,observed,details,memory>>
Enrich == /\ status="confirmed" /\ details'=TRUE
          /\ UNCHANGED <<live,included,status,tries,paid,observed,memory>>
Replace == /\ status="expired" /\ live'=TRUE /\ included'="none" /\ tries'=0
           /\ status'="built" /\ observed'={} /\ memory'=TRUE /\ details'=FALSE /\ UNCHANGED paid
Next == Relay \/ Reload \/ Timeout \/ Include \/ Close \/ Absence \/ Expire \/ Observe \/ Enrich \/ Replace \/ UNCHANGED vars
Safe == /\ paid<=1 /\ tries<=3 /\ (status="expired" => (~live /\ included="none" /\ observed={1,2}))
        /\ (status \in {"confirmed","failed"} => status=included)
        /\ (paid=1 <=> included="confirmed") /\ (details => status="confirmed")
====
