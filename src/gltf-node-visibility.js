const name = 'KHR_node_visibility';

export const nodeVisibility = {
  name,
  import: parser => ({
    name,
    afterRoot({scenes}) {
      for (const scene of scenes) scene.traverse(object => {
        const index = parser.associations.get(object)?.nodes;
        const state = parser.json.nodes?.[index]?.extensions?.[name];
        if (state) object.visible = state.visible ?? true;
      });
    },
  }),
  export: writer => ({
    writeNode(object, json) {
      if (object.visible) return;
      json.extensions ??= {};
      json.extensions[name] = {visible:false};
      writer.extensionsUsed[name] = true;
    },
  }),
};
