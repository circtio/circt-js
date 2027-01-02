// Thin Node-API adapter for the two stable, handle-based ABIs. Neither
// library is linked into the addon. A graph session needs no compiler.
#define NAPI_VERSION 8
#include <node_api.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct session {
    uint64_t id;
    struct session *next;
} session;

typedef struct {
    void *module;
    uint32_t (*version)(void);
    uint64_t context;
    uint64_t (*create)(const uint8_t *, size_t);
    uint64_t (*host_call)(uint64_t, const uint8_t *, size_t, const uint8_t *, size_t);
    uint64_t (*graph_call)(uint64_t, const uint8_t *, size_t);
    uint64_t (*opened)(uint64_t);
    session *sessions;
    int32_t (*status)(uint64_t);
    size_t (*size)(uint64_t);
    size_t (*copy)(uint64_t, uint8_t *, size_t);
    int32_t (*release)(uint64_t);
} library;

static const napi_type_tag tag = { 0x43495243545f4a53ULL, 0x5f42524944474531ULL };

static napi_value fail(napi_env env, const char *reason) {
    napi_throw_error(env, NULL, reason);
    return NULL;
}

static void close_library(napi_env env, void *data, void *hint) {
    (void)env;
    (void)hint;
    library *lib = data;
    // Workers can stop without running JS finalizers. Drain only the
    // sessions opened by this external, before unloading its library.
    while (lib->sessions) {
        session *head = lib->sessions;
        lib->sessions = head->next;
        lib->release(head->id);
        free(head);
    }
    if (lib->context) lib->release(lib->context);
    if (lib->module) dlclose(lib->module);
    free(lib);
}

static library *get_library(napi_env env, napi_value obj) {
    bool matches = false;
    void *p = NULL;
    if (napi_check_object_type_tag(env, obj, &tag, &matches) != napi_ok || !matches ||
        napi_get_value_external(env, obj, &p) != napi_ok) return NULL;
    return p;
}

static bool buffer(napi_env env, napi_value arg, uint8_t **p, size_t *len) {
    void *data = NULL;
    if (napi_get_buffer_info(env, arg, &data, len) != napi_ok) return false;
    *p = data;
    return true;
}

static napi_value load(napi_env env, napi_callback_info info) {
    size_t argc = 2, length = 0;
    napi_value args[2], output;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || !argc ||
        napi_get_value_string_utf8(env, args[0], NULL, 0, &length) != napi_ok || !length)
        return fail(env, "expected a native library path");

    char *path = malloc(length + 1);
    if (!path) return fail(env, "allocation failed");
    if (napi_get_value_string_utf8(env, args[0], path, length + 1, &length) != napi_ok ||
        path[0] != '/' || strlen(path) != length) {
        free(path);
        return fail(env, "expected an absolute library path");
    }
    library *lib = calloc(1, sizeof(*lib));
    if (!lib) { free(path); return fail(env, "allocation failed"); }
    lib->module = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    free(path);
    if (!lib->module) {
        const char *error = dlerror();
        free(lib);
        return fail(env, error ? error : "cannot load library");
    }

    const char *error = "unrecognized native ABI";
#define LOAD(member, name) do {                                    \
    *(void **)(&lib->member) = dlsym(lib->module, name);            \
    if (!lib->member) { error = "missing " name; goto failed; }     \
} while (0)
    if (argc == 2) {
        uint8_t *dir;
        size_t n;
        LOAD(version, "circtio_abi_version");
        if (lib->version() != 2) goto failed;
        LOAD(create, "circtio_context_create");
        LOAD(host_call, "circtio_request");
        LOAD(status, "circtio_result_status");
        LOAD(size, "circtio_result_size");
        LOAD(copy, "circtio_result_copy");
        LOAD(release, "circtio_release");
        error = "invalid compiler directory";
        if (!buffer(env, args[1], &dir, &n) || !(lib->context = lib->create(dir, n))) goto failed;
    } else {
        LOAD(version, "circt_graph_abi_version");
        if (lib->version() != 1) goto failed;
        LOAD(graph_call, "circt_graph_request");
        LOAD(opened, "circt_graph_result_session");
        LOAD(size, "circt_graph_result_size");
        LOAD(copy, "circt_graph_result_copy");
        LOAD(release, "circt_graph_release");
    }
#undef LOAD
    error = "could not construct the native library handle";
    if (napi_create_external(env, lib, close_library, NULL, &output) != napi_ok) goto failed;
    // The external owns the library from here on, even if tagging fails.
    if (napi_type_tag_object(env, output, &tag) != napi_ok) return fail(env, error);
    return output;

failed:
    close_library(env, lib, NULL);
    return fail(env, error);
}

static napi_value request(napi_env env, napi_callback_info info) {
    size_t argc = 3, size;
    napi_value args[3], result;
    uint8_t *data;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 3 ||
        !buffer(env, args[2], &data, &size)) return fail(env, "invalid native request");
    library *lib = get_library(env, args[0]);
    if (!lib) return fail(env, "expected a live library handle");
    uint64_t id, target = 0;
    if (lib->context) {
        uint8_t *op;
        size_t len;
        if (!buffer(env, args[1], &op, &len)) return fail(env, "expected a compiler operation");
        id = lib->host_call(lib->context, op, len, data, size);
    } else {
        bool exact;
        if (napi_get_value_bigint_uint64(env, args[1], &target, &exact) != napi_ok || !exact)
            return fail(env, "invalid graph session handle");
        id = lib->graph_call(target, data, size);
    }
    if (!id) return fail(env, "native request rejected");
    const uint64_t opened = lib->opened && !target ? lib->opened(id) : 0;
    const int32_t status = lib->status ? lib->status(id) : 0;
    const size_t n = lib->size(id);
    void *output = NULL;
    bool ok = napi_create_buffer(env, n, &output, &result) == napi_ok &&
              (!n || lib->copy(id, output, n) == n);
    lib->release(id);
    if (opened) {
        session *entry = ok ? malloc(sizeof(*entry)) : NULL;
        if (!entry) {
            lib->release(opened);
            return fail(env, ok ? "allocation failed" : "could not read native response");
        }
        entry->id = opened;
        entry->next = lib->sessions;
        lib->sessions = entry;
    }
    if (!ok) return fail(env, "could not read native response");
    if (status) {
        napi_value message, exception;
        if (!n || napi_create_string_utf8(env, output, n, &message) != napi_ok ||
            napi_create_error(env, NULL, message, &exception) != napi_ok)
            return fail(env, "compiler request failed");
        napi_throw(env, exception);
        return NULL;
    }
    return result;
}

static napi_value release(napi_env env, napi_callback_info info) {
    napi_value args[2], ok;
    size_t argc = 2;
    uint64_t id;
    bool exact;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 2 ||
        napi_get_value_bigint_uint64(env, args[1], &id, &exact) != napi_ok || !exact)
        return fail(env, "invalid graph session handle");
    library *lib = get_library(env, args[0]);
    if (!lib || lib->context) return fail(env, "expected a graph library handle");
    session **link = &lib->sessions;
    while (*link && (*link)->id != id) link = &(*link)->next;
    bool released = false;
    if (*link) {
        session *entry = *link;
        *link = entry->next;
        free(entry);
        released = lib->release(id) == 0;
    }
    if (napi_get_boolean(env, released, &ok) != napi_ok) return NULL;
    return ok;
}

NAPI_MODULE_INIT() {
    const napi_property_descriptor exports_list[] = {
        {"load", NULL, load, NULL, NULL, NULL, napi_default, NULL},
        {"request", NULL, request, NULL, NULL, NULL, napi_default, NULL},
        {"release", NULL, release, NULL, NULL, NULL, napi_default, NULL},
    };
    if (napi_define_properties(env, exports, 3, exports_list) != napi_ok) return NULL;
    return exports;
}
