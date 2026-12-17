import strawberry
from strawberry.extensions import (
    DisableIntrospection,
    MaxAliasesLimiter,
    MaxTokensLimiter,
    QueryDepthLimiter,
)
from strawberry.schema.config import StrawberryConfig

from config import settings
from graphql.resolvers.auth import Mutation as AuthMutation
from graphql.resolvers.auth import Query as AuthQuery
from graphql.resolvers.bi import Mutation as BiMutation
from graphql.resolvers.bi import Query as BiQuery
from graphql.resolvers.crud import Mutation as CrudMutation
from graphql.resolvers.crud import Query as CrudQuery


@strawberry.type
class RootQuery(AuthQuery, CrudQuery, BiQuery):
    pass


@strawberry.type
class RootMutation(AuthMutation, CrudMutation, BiMutation):
    pass


_extensions = [
    QueryDepthLimiter(max_depth=settings.max_query_depth),
    MaxAliasesLimiter(max_alias_count=50),
    MaxTokensLimiter(max_token_count=10000),
]
if settings.is_production:
    _extensions.append(DisableIntrospection())


schema = strawberry.Schema(
    query=RootQuery,
    mutation=RootMutation,
    config=StrawberryConfig(auto_camel_case=False),
    extensions=_extensions,
)
