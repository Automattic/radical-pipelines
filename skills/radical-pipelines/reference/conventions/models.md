# Models

Defaults for the model each profile and council member is spawned on, and for its subagent model: the model its roles delegate to. Each is a model name as the project writes it. A member without its own takes its profile's; a profile without a model runs on yours, and a role without a subagent model delegates on its own model.

`secretary` gives the model of every council's secretary, and `<profile>-secretary` that of one council's. A secretary delegates nothing, so it has no subagent model.
