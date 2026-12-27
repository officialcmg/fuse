---- MODULE Retry ----
EXTENDS Naturals
VARIABLES live, included, status, tries, paid
vars == <<live, included, status, tries, paid>>
Init == live=TRUE /\ included=FALSE /\ status="built" /\ tries=0 /\ paid=0
Relay == /\ live /\ status \in {"built","unknown"} /\ tries<3
         /\ tries'=tries+1 /\ status'="pending"
         /\ UNCHANGED <<live,included,paid>>
Timeout == /\ status="pending" /\ status'="unknown"
           /\ UNCHANGED <<live,included,tries,paid>>
Include == /\ tries>0 /\ live /\ ~included /\ included'=TRUE
           /\ paid'=paid+1 /\ UNCHANGED <<live,status,tries>>
Close == live /\ live'=FALSE /\ UNCHANGED <<included,status,tries,paid>>
Resolve == /\ (~live \/ included)
           /\ status'=IF included THEN "confirmed" ELSE "expired"
           /\ UNCHANGED <<live,included,tries,paid>>
Replace == /\ status="expired" /\ live'=TRUE /\ included'=FALSE /\ tries'=0
           /\ status'="built" /\ UNCHANGED paid
Next == Relay \/ Timeout \/ Include \/ Close \/ Resolve \/ Replace
Safe == paid<=1 /\ (status="expired" => (~live /\ ~included))
====
