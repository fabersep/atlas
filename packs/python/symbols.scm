; Declarations the Python pack reads. Every function, class, assignment and type alias is captured; the describe module
; keeps those at module or class level (also inside if and try blocks) and the fields a constructor assigns.

(function_definition) @symbol
(class_definition) @symbol
(expression_statement (assignment) @symbol)
(type_alias_statement) @symbol
